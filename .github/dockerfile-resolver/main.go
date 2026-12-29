// Command dockerfile-resolver resolves Dockerfiles with BuildKit's own
// Dockerfile frontend, without running any build step. It reads the
// Dockerfiles as JSON on standard input and opens no paths itself. For each
// file it prints the syntax directive, the user every stage ends with and the
// image it starts from, the images the build would pull, the frontend's check warnings and the checks
// the file's # check comments skip, as JSON on standard output. With
// -trusted-registries it looks images up only in those registries. The
// repository's Dockerfile policy test applies its rules to that output.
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
	"slices"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/distribution/reference"
	"github.com/moby/buildkit/client/llb"
	"github.com/moby/buildkit/client/llb/sourceresolver"
	"github.com/moby/buildkit/frontend/dockerfile/dockerfile2llb"
	"github.com/moby/buildkit/frontend/dockerfile/instructions"
	"github.com/moby/buildkit/frontend/dockerfile/linter"
	"github.com/moby/buildkit/frontend/dockerfile/parser"
	"github.com/opencontainers/go-digest"
	ocispecs "github.com/opencontainers/image-spec/specs-go/v1"
)

const (
	buildkitModule = "github.com/moby/buildkit"
	maxInputBytes  = 64 << 20
	targetStageArg = "TARGETSTAGE"
	frontend1290   = "1.29.0"
)

// The docker/dockerfile release whose frontend code each BuildKit release
// contains. dockerfile/1.29.0, dockerfile/1.29.0-labs and v0.35.0 are one
// commit, and v0.35.1 and v0.35.2 change nothing the frontend runs:
//
//	git ls-remote --tags https://github.com/moby/buildkit 'refs/tags/dockerfile/1.29.0^{}' 'refs/tags/v0.35.0^{}'
//	git diff --stat v0.35.0 v0.35.2 -- frontend/dockerfile frontend/dockerui
//
// Add each BuildKit release, checked the same way, before go.mod moves to it.
var frontendReleases = map[string]string{"v0.35.0": frontend1290, "v0.35.1": frontend1290, "v0.35.2": frontend1290}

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
	Syntax     string        `json:"syntax"`
	CheckSkips []string      `json:"checkSkips"`
	Warnings   []string      `json:"warnings"`
	Stages     []stageReport `json:"stages"`
	Images     []string      `json:"images"`
}

type stageReport struct {
	Name  string `json:"name"`
	Final bool   `json:"final"`
	// The stage has its own USER instruction. Its last one decides the user,
	// so an empty user then means that USER expanded to nothing.
	SetsUser bool   `json:"setsUser"`
	User     string `json:"user"`
	// The external image the stage starts from, directly or through earlier
	// stages, normalized; empty for scratch.
	Base string `json:"base"`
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
// registryResolver does not guard its cache, so one mutex
// serializes resolution and guards every field.
type collector struct {
	mu       sync.Mutex
	next     llb.ImageMetaResolver
	trusted  map[string]struct{} // nil trusts every registry
	images   map[string]struct{}
	warnings map[string]struct{}
	// A base image has an ONBUILD trigger that names TARGETSTAGE.
	targetStageTrigger bool
}

func newCollector(next llb.ImageMetaResolver, trusted map[string]struct{}) *collector {
	return &collector{next: next, trusted: trusted, images: map[string]struct{}{}, warnings: map[string]struct{}{}}
}

// ResolveImageConfig records every image the frontend looks up, with the
// digest the lookup returned, as the frontend pins it. Every lookup, for FROM,
// COPY --from and RUN --mount alike, passes here, so a registry that is not
// trusted fails before any request reaches it.
func (c *collector) ResolveImageConfig(ctx context.Context, ref string, opt sourceresolver.Opt) (string, digest.Digest, []byte, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if err := c.checkRegistry(ref); err != nil {
		return "", "", nil, err
	}
	resolved, dgst, config, err := c.next.ResolveImageConfig(ctx, ref, opt)
	if err != nil {
		return "", "", nil, err
	}
	image := resolved
	if dgst != "" && !strings.Contains(image, "@") {
		image += "@" + dgst.String()
	}
	c.images[image] = struct{}{}
	var onBuild struct {
		Config struct {
			OnBuild []string `json:"OnBuild"`
		} `json:"config"`
	}
	if json.Unmarshal(config, &onBuild) == nil {
		for _, trigger := range onBuild.Config.OnBuild {
			if strings.Contains(trigger, targetStageArg) {
				c.targetStageTrigger = true
			}
		}
	}
	return resolved, dgst, config, nil
}

func (c *collector) checkRegistry(ref string) error {
	if c.trusted == nil {
		return nil
	}
	named, err := reference.ParseNormalizedNamed(ref)
	if err != nil {
		return err
	}
	if _, ok := c.trusted[reference.Domain(named)]; !ok {
		return fmt.Errorf("%s: registry %s is not trusted, so it was not contacted", ref, reference.Domain(named))
	}
	return nil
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
	trustedList := flag.String("trusted-registries", "", "comma-separated registries images may come from; any other fails before a request (default: any)")
	flag.CommandLine.SetOutput(os.Stderr)
	flag.Usage = func() {
		_, _ = fmt.Fprintln(os.Stderr, `usage: dockerfile-resolver [-offline] [-trusted-registries docker.io,...] < [{"path": "...", "source": "..."}, ...]`)
		flag.PrintDefaults()
	}
	flag.Parse()
	if flag.NArg() != 0 {
		flag.Usage()
		os.Exit(2)
	}
	given := false
	flag.Visit(func(f *flag.Flag) { given = given || f.Name == "trusted-registries" })
	trusted, err := parseTrusted(*trustedList, given)
	if err == nil {
		err = run(*offline, trusted, os.Stdin, os.Stdout)
	}
	if err != nil {
		_, _ = fmt.Fprintln(os.Stderr, "dockerfile-resolver:", err)
		os.Exit(2)
	}
}

// parseTrusted reads -trusted-registries. Without the flag every registry is
// trusted; with it, the list must name a registry, so an empty allowlist
// can never widen into trusting every registry.
func parseTrusted(list string, given bool) (map[string]struct{}, error) {
	if !given {
		return nil, nil
	}
	trusted := map[string]struct{}{}
	for registry := range strings.SplitSeq(list, ",") {
		if registry = strings.TrimSpace(registry); registry != "" {
			trusted[registry] = struct{}{}
		}
	}
	if len(trusted) == 0 {
		return nil, errors.New("-trusted-registries names no registry")
	}
	return trusted, nil
}

func run(offline bool, trusted map[string]struct{}, stdin io.Reader, stdout io.Writer) error {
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
		login, err := hubCredentials(os.Getenv)
		if err != nil {
			return err
		}
		resolver = newRegistryResolver(login)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()
	out := report{Buildkit: buildkit, Frontend: frontend, Files: make([]fileReport, 0, len(inputs))}
	// Files resolve one at a time; each collector serializes its own file.
	for _, in := range inputs {
		file := resolveFile(ctx, []byte(in.Source), resolver, trusted)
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
		frontend, ok := frontendReleases[dep.Version]
		if !ok {
			return "", "", fmt.Errorf("no docker/dockerfile release recorded for %s %s; add it to frontendReleases", buildkitModule, dep.Version)
		}
		return dep.Version, frontend, nil
	}
	return "", "", fmt.Errorf("%s is not linked into this binary", buildkitModule)
}

// checkSkips reports the checks # check comments turn off, parsed the way the
// frontend parses them: the file's directive, and a # check comment directly
// above an instruction, which the frontend merges into that instruction's
// checks.
func checkSkips(source []byte, root *parser.Node) ([]string, error) {
	skips := map[string]struct{}{}
	directive, _, _, _ := parser.ParseDirective("check", source)
	if err := addSkips(skips, directive); err != nil {
		return nil, err
	}
	for _, node := range root.Children {
		for _, comment := range node.PrevComment {
			directives := parser.DirectiveParser{}
			directives.SetComment("") // PrevComment has no leading #
			d, _ := directives.ParseLine([]byte(comment))
			if d == nil || d.Name != "check" {
				continue
			}
			options, _, _ := strings.Cut(d.Value, " ")
			if err := addSkips(skips, options); err != nil {
				return nil, fmt.Errorf("line %d: %w", node.StartLine, err)
			}
		}
	}
	return sortedKeys(skips), nil
}

func addSkips(skips map[string]struct{}, options string) error {
	config, err := linter.ParseLintOptions(options)
	if err != nil {
		return err
	}
	if config.SkipAll {
		skips["all"] = struct{}{}
	}
	for _, rule := range config.SkipRules {
		if rule != "" {
			skips[rule] = struct{}{}
		}
	}
	return nil
}

// declaresTargetStage reports an ARG TARGETSTAGE with a default, or an ONBUILD
// trigger that names TARGETSTAGE. A build argument would override either.
func declaresTargetStage(metaArgs []instructions.ArgCommand, stages []instructions.Stage) bool {
	if slices.ContainsFunc(metaArgs, defaultsTargetStage) {
		return true
	}
	for _, stage := range stages {
		if slices.ContainsFunc(stage.Commands, commandDeclaresTargetStage) {
			return true
		}
	}
	return false
}

func commandDeclaresTargetStage(command instructions.Command) bool {
	switch c := command.(type) {
	case *instructions.ArgCommand:
		return defaultsTargetStage(*c)
	case *instructions.OnbuildCommand:
		return strings.Contains(c.Expression, targetStageArg)
	}
	return false
}

func defaultsTargetStage(arg instructions.ArgCommand) bool {
	return slices.ContainsFunc(arg.Args, func(kv instructions.KeyValuePairOptional) bool {
		return kv.Key == targetStageArg && kv.Value != nil
	})
}

// stageTarget returns the target and build arguments that resolve the stage at
// index as the final build sees it. Each stage but the last resolves with
// itself as the target, which sets TARGETSTAGE. The final build sets it to the
// last stage's name, or "default", and a build argument restores that value
// exactly unless an ARG TARGETSTAGE default, which a build argument would
// override, exists.
func stageTarget(stages []instructions.Stage, index int, targetStageDefault bool) (string, map[string]string, error) {
	last := len(stages) - 1
	if index == last {
		// An empty target is the last stage. AllStages makes the frontend
		// resolve and check every stage, as docker build --check does.
		return "", map[string]string{}, nil
	}
	name := stages[index].Name
	if name == "" {
		return "", nil, fmt.Errorf("stage %d has no name, so it cannot be resolved on its own; add AS <name>", index)
	}
	if targetStageDefault {
		return "", nil, fmt.Errorf("stage %s cannot be resolved as the final build sees it: an ARG TARGETSTAGE default or an ONBUILD trigger naming TARGETSTAGE depends on the target", name)
	}
	finalTarget := stages[last].Name
	if finalTarget == "" {
		finalTarget = "default"
	}
	return name, map[string]string{targetStageArg: finalTarget}, nil
}

func resolveFile(ctx context.Context, source []byte, resolver llb.ImageMetaResolver, trusted map[string]struct{}) fileReport {
	file := fileReport{CheckSkips: []string{}, Warnings: []string{}, Stages: []stageReport{}, Images: []string{}}
	// The directive docker build reads to choose the frontend image.
	file.Syntax, _, _, _ = parser.DetectSyntax(source)
	ast, err := parser.Parse(strings.NewReader(string(source)))
	if err != nil {
		file.Error = err.Error()
		return file
	}
	skips, err := checkSkips(source, ast.AST)
	if err != nil {
		file.Error = err.Error()
		return file
	}
	file.CheckSkips = skips
	// The parser merges a # check comment above an instruction into the linter
	// it is given, so it needs one even though this one reports nothing.
	stages, metaArgs, err := instructions.Parse(ast.AST, linter.New(&linter.Config{}))
	if err != nil {
		file.Error = err.Error()
		return file
	}
	if len(stages) == 0 {
		file.Error = "no FROM instruction"
		return file
	}
	targetStageDefault := declaresTargetStage(metaArgs, stages)
	results := newCollector(resolver, trusted)
	for index, stage := range stages {
		final := index == len(stages)-1
		target, buildArgs, err := stageTarget(stages, index, targetStageDefault)
		if err != nil {
			file.Error = err.Error()
			return file
		}
		user, err := resolveStage(ctx, source, target, buildArgs, final, results)
		if err != nil {
			file.Error = err.Error()
			return file
		}
		base, err := stageBase(ctx, source, ast.AST, stages[:index+1], buildArgs)
		if err != nil {
			file.Error = err.Error()
			return file
		}
		file.Stages = append(file.Stages, stageReport{Name: stage.Name, Final: final, SetsUser: setsUser(stage), User: user, Base: base})
	}
	results.mu.Lock()
	defer results.mu.Unlock()
	if len(stages) > 1 && results.targetStageTrigger {
		file.Error = "a base image's ONBUILD trigger names TARGETSTAGE, which depends on the target, so the stages cannot be resolved as the final build sees them"
		file.Stages = []stageReport{}
		return file
	}
	file.Images = sortedKeys(results.images)
	file.Warnings = sortedKeys(results.warnings)
	return file
}

// stageBase reports the external image the last of the given stages starts from.
// It resolves the global arguments and FROM instructions alone, so an image that
// COPY --from or RUN --mount=from pulls into the stage cannot be mistaken for it.
func stageBase(ctx context.Context, source []byte, root *parser.Node, stages []instructions.Stage, buildArgs map[string]string) (string, error) {
	var skeleton strings.Builder
	for _, node := range root.Children {
		if strings.EqualFold(node.Value, "from") {
			lines := strings.SplitAfter(string(source), "\n")
			skeleton.WriteString(strings.Join(lines[:node.StartLine-1], ""))
			break
		}
	}
	for _, stage := range stages {
		skeleton.WriteString("FROM " + stage.BaseName)
		if stage.Name != "" {
			skeleton.WriteString(" AS " + stage.Name)
		}
		skeleton.WriteString("\n")
	}
	results := newCollector(offlineResolver{}, nil)
	if _, err := resolveStage(ctx, []byte(skeleton.String()), stages[len(stages)-1].Name, buildArgs, false, results); err != nil {
		return "", err
	}
	images := sortedKeys(results.images)
	if len(images) > 1 {
		return "", fmt.Errorf("a stage starts from several images: %s", strings.Join(images, ", "))
	}
	return strings.Join(images, ""), nil
}

func setsUser(stage instructions.Stage) bool {
	for _, command := range stage.Commands {
		if _, ok := command.(*instructions.UserCommand); ok {
			return true
		}
	}
	return false
}

// resolveStage resolves one target. Warnings count from every pass: the final
// pass checks every stage, but sets up ONBUILD triggers only for the stages its
// target reaches.
func resolveStage(ctx context.Context, source []byte, target string, buildArgs map[string]string, final bool, results *collector) (string, error) {
	targetPlatform := platform
	result, err := dockerfile2llb.Dockerfile2LLB(ctx, source, dockerfile2llb.ConvertOpt{
		BuildArgs:      buildArgs,
		Target:         target,
		MetaResolver:   results,
		TargetPlatform: &targetPlatform,
		AllStages:      final,
		Warn: func(rule, _, _, message string, location []parser.Range) {
			results.warn(rule, message, location)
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
