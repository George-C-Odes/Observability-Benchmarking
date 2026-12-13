// Command dockerfile-resolver resolves Dockerfiles with BuildKit's own
// Dockerfile frontend, without running any build step. It reads the
// Dockerfiles as JSON on standard input and opens no paths itself. For each
// file it prints the user every stage ends with, the images the build would
// pull, the frontend's check warnings and the checks the file's # check
// directive skips, as JSON on standard output. The repository's Dockerfile
// policy test applies its rules to that output.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"runtime/debug"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/moby/buildkit/client/llb"
	"github.com/moby/buildkit/client/llb/imagemetaresolver"
	"github.com/moby/buildkit/client/llb/sourceresolver"
	"github.com/moby/buildkit/frontend/dockerfile/dockerfile2llb"
	"github.com/moby/buildkit/frontend/dockerfile/instructions"
	"github.com/moby/buildkit/frontend/dockerfile/linter"
	"github.com/moby/buildkit/frontend/dockerfile/parser"
	"github.com/moby/buildkit/frontend/dockerui"
	digest "github.com/opencontainers/go-digest"
	ocispecs "github.com/opencontainers/image-spec/specs-go/v1"
)

const (
	buildkitModule = "github.com/moby/buildkit"
	maxInputBytes  = 64 << 20
)

// The docker/dockerfile release line each BuildKit minor release line ships.
// dockerfile/1.29.0 and v0.35.0 are the same commit:
//
//	git ls-remote --tags https://github.com/moby/buildkit 'refs/tags/dockerfile/1.29.0^{}' 'refs/tags/v0.35.0^{}'
//
// Add the new pair, checked the same way, when either pin moves to a new minor.
var frontendReleases = map[string]string{"v0.35": "1.29"}

// The hosted runners and every image in this repository are linux/amd64.
var platform = ocispecs.Platform{OS: "linux", Architecture: "amd64"}

type input struct {
	Path   string `json:"path"`
	Source string `json:"source"`
}

type report struct {
	Buildkit string       `json:"buildkit"`
	Frontend string       `json:"frontend"`
	Files    []fileReport `json:"files"`
}

type fileReport struct {
	Path       string        `json:"path"`
	Error      string        `json:"error,omitempty"`
	CheckSkips []string      `json:"checkSkips"`
	Warnings   []string      `json:"warnings"`
	Stages     []stageReport `json:"stages"`
	Images     []string      `json:"images"`
}

type stageReport struct {
	Name  string `json:"name"`
	Final bool   `json:"final"`
	User  string `json:"user"`
}

// offlineResolver gives every base image an empty configuration, without
// layers, so fixtures resolve without a registry. The frontend treats a
// layerless image as scratch and records no pull for it, which is why
// collector records every reference the frontend resolves instead.
type offlineResolver struct{}

func (offlineResolver) ResolveImageConfig(_ context.Context, ref string, _ sourceresolver.Opt) (string, digest.Digest, []byte, error) {
	config, err := json.Marshal(ocispecs.Image{Platform: platform, RootFS: ocispecs.RootFS{Type: "layers"}})
	return ref, "", config, err
}

// collector gathers one file's results. BuildKit resolves independent stages
// concurrently and can report warnings from those goroutines, while
// imagemetaresolver guards its cache only per reference, so one mutex
// serializes resolution and guards both sets.
type collector struct {
	mu       sync.Mutex
	next     llb.ImageMetaResolver
	images   map[string]struct{}
	warnings map[string]struct{}
}

func newCollector(next llb.ImageMetaResolver) *collector {
	return &collector{next: next, images: map[string]struct{}{}, warnings: map[string]struct{}{}}
}

// ResolveImageConfig records every image the frontend looks up, with the
// digest the lookup returned, as the frontend pins it.
func (c *collector) ResolveImageConfig(ctx context.Context, ref string, opt sourceresolver.Opt) (string, digest.Digest, []byte, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	resolved, dgst, config, err := c.next.ResolveImageConfig(ctx, ref, opt)
	if err != nil {
		return "", "", nil, err
	}
	image := resolved
	if dgst != "" && !strings.Contains(image, "@") {
		image += "@" + dgst.String()
	}
	c.images[image] = struct{}{}
	return resolved, dgst, config, nil
}

func (c *collector) warn(rule, message string, location []parser.Range) {
	line := 0
	if len(location) > 0 {
		line = location[0].Start.Line
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	c.warnings[fmt.Sprintf("%d: %s: %s", line, rule, message)] = struct{}{}
}

func main() {
	offline := flag.Bool("offline", false, "give base images an empty configuration instead of reading it from their registry")
	flag.CommandLine.SetOutput(os.Stderr)
	flag.Usage = func() {
		fmt.Fprintln(os.Stderr, `usage: dockerfile-resolver [-offline] < [{"path": "...", "source": "..."}, ...]`)
		flag.PrintDefaults()
	}
	flag.Parse()
	if flag.NArg() != 0 {
		flag.Usage()
		os.Exit(2)
	}
	if err := run(*offline, os.Stdin, os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, "dockerfile-resolver:", err)
		os.Exit(2)
	}
}

func run(offline bool, stdin io.Reader, stdout io.Writer) error {
	buildkit, frontend, err := frontendVersion()
	if err != nil {
		return err
	}
	data, err := io.ReadAll(io.LimitReader(stdin, maxInputBytes+1))
	if err != nil {
		return err
	}
	if len(data) > maxInputBytes {
		return fmt.Errorf("input exceeds %d bytes", maxInputBytes)
	}
	var inputs []input
	if err := json.Unmarshal(data, &inputs); err != nil {
		return fmt.Errorf("input must be a JSON array of {path, source} objects: %w", err)
	}
	if len(inputs) == 0 {
		return errors.New("no Dockerfiles in the input")
	}
	var resolver llb.ImageMetaResolver = offlineResolver{}
	if !offline {
		resolver = imagemetaresolver.Default()
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()
	out := report{Buildkit: buildkit, Frontend: frontend, Files: make([]fileReport, 0, len(inputs))}
	// Files resolve one at a time; each collector serializes its own file.
	for _, in := range inputs {
		file := resolveFile(ctx, []byte(in.Source), resolver)
		file.Path = in.Path
		out.Files = append(out.Files, file)
	}
	encoder := json.NewEncoder(stdout)
	encoder.SetIndent("", "  ")
	return encoder.Encode(out)
}

// frontendVersion reads the BuildKit version this binary was built with, so the
// reported pairing cannot drift from go.mod.
func frontendVersion() (string, string, error) {
	info, ok := debug.ReadBuildInfo()
	if !ok {
		return "", "", errors.New("no build information: build the resolver in module mode")
	}
	for _, dep := range info.Deps {
		if dep.Replace != nil {
			dep = dep.Replace
		}
		if dep.Path != buildkitModule {
			continue
		}
		parts := strings.SplitN(dep.Version, ".", 3)
		if len(parts) < 2 {
			return "", "", fmt.Errorf("unexpected %s version %q", buildkitModule, dep.Version)
		}
		frontend, ok := frontendReleases[parts[0]+"."+parts[1]]
		if !ok {
			return "", "", fmt.Errorf("no docker/dockerfile release recorded for %s %s; add it to frontendReleases", buildkitModule, dep.Version)
		}
		return dep.Version, frontend, nil
	}
	return "", "", fmt.Errorf("%s is not linked into this binary", buildkitModule)
}

// checkSkips reports the checks a # check directive turns off, parsed the
// way the frontend parses it.
func checkSkips(source []byte) ([]string, error) {
	directive, _, _, _ := parser.ParseDirective("check", source)
	config, err := linter.ParseLintOptions(directive)
	if err != nil {
		return nil, err
	}
	if config.SkipAll {
		return []string{"all"}, nil
	}
	skips := []string{}
	for _, rule := range config.SkipRules {
		if rule != "" {
			skips = append(skips, rule)
		}
	}
	return skips, nil
}

func resolveFile(ctx context.Context, source []byte, resolver llb.ImageMetaResolver) fileReport {
	file := fileReport{CheckSkips: []string{}, Warnings: []string{}, Stages: []stageReport{}, Images: []string{}}
	skips, err := checkSkips(source)
	if err != nil {
		file.Error = err.Error()
		return file
	}
	file.CheckSkips = skips
	ast, err := parser.Parse(strings.NewReader(string(source)))
	if err != nil {
		file.Error = err.Error()
		return file
	}
	stages, _, err := instructions.Parse(ast.AST, nil)
	if err != nil {
		file.Error = err.Error()
		return file
	}
	if len(stages) == 0 {
		file.Error = "no FROM instruction"
		return file
	}
	results := newCollector(resolver)
	for index, stage := range stages {
		final := index == len(stages)-1
		if !final && stage.Name == "" {
			file.Error = fmt.Sprintf("stage %d has no name, so it cannot be resolved on its own; add AS <name>", index)
			return file
		}
		target := stage.Name
		if final {
			// An empty target is the last stage. AllStages makes the frontend
			// resolve and check every stage, as docker build --check does.
			target = ""
		}
		user, err := resolveStage(ctx, source, target, final, results)
		if err != nil {
			file.Error = err.Error()
			return file
		}
		file.Stages = append(file.Stages, stageReport{Name: stage.Name, Final: final, User: user})
	}
	results.mu.Lock()
	defer results.mu.Unlock()
	file.Images = sortedKeys(results.images)
	file.Warnings = sortedKeys(results.warnings)
	return file
}

func resolveStage(ctx context.Context, source []byte, target string, final bool, results *collector) (string, error) {
	targetPlatform := platform
	result, err := dockerfile2llb.Dockerfile2LLB(ctx, source, dockerfile2llb.ConvertOpt{
		Config:         dockerui.Config{BuildArgs: map[string]string{}, Target: target},
		MetaResolver:   results,
		TargetPlatform: &targetPlatform,
		AllStages:      final,
		Warn: func(rule, _, _, message string, location []parser.Range) {
			if final { // the final pass checks every stage
				results.warn(rule, message, location)
			}
		},
	})
	if err != nil {
		return "", err
	}
	if result.Image == nil {
		return "", errors.New("the frontend returned no image configuration")
	}
	return result.Image.Config.User, nil
}

func sortedKeys(set map[string]struct{}) []string {
	keys := make([]string, 0, len(set))
	for key := range set {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys
}
