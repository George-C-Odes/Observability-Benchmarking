import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { modules as inventoryModules } from '../coverage/java-modules.mjs';

const repositoryRoot = fileURLToPath(new URL('../../', import.meta.url));
// Fixed, repository-relative output. No CLI or environment input selects a path.
export const reactorDirectoryName = '.codeql-java-reactor';
// Each module's own Maven JVM/CLI settings. A reactor reads only the aggregator's
// .mvn directory, so these are merged there to keep every module's settings.
const configFiles = Object.freeze(['jvm.config', 'maven.config']);

/** Returns each distinct non-empty line once, in first-seen order. */
export function mergeConfigLines(sources) {
  const lines = [];
  for (const source of sources) {
    for (const line of source.replaceAll('\r\n', '\n').split('\n').map((entry) => entry.trim())) {
      if (line && !lines.includes(line)) lines.push(line);
    }
  }
  return lines;
}

/**
 * Builds an aggregator POM for the inventory modules. Module paths are relative
 * to the aggregator directory and come from the validated coverage inventory.
 */
export function aggregatorPom(moduleDirs, aggregatorDir, root = repositoryRoot) {
  if (moduleDirs.length === 0) throw new Error('At least one JVM module is required');
  const entries = moduleDirs.map((moduleDir) => {
    const relativePath = path.relative(aggregatorDir, path.join(root, moduleDir)).split(path.sep).join('/');
    if (!/^[A-Za-z0-9_./-]+$/.test(relativePath)) throw new Error(`Unsupported module path: ${moduleDir}`);
    return `    <module>${relativePath}</module>`;
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<project xmlns="http://maven.apache.org/POM/4.0.0"',
    '         xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"',
    '         xsi:schemaLocation="http://maven.apache.org/POM/4.0.0 https://maven.apache.org/xsd/maven-4.0.0.xsd">',
    '  <modelVersion>4.0.0</modelVersion>',
    '  <!-- Generated for CodeQL extraction only; never committed or deployed. -->',
    '  <groupId>io.github.georgecodes.ci</groupId>',
    '  <artifactId>codeql-java-reactor</artifactId>',
    '  <version>0</version>',
    '  <packaging>pom</packaging>',
    '  <modules>',
    ...entries,
    '  </modules>',
    '</project>',
    '',
  ].join('\n');
}

function readModuleConfig(moduleDir, file, root) {
  const configPath = path.join(root, moduleDir, '.mvn', file);
  return existsSync(configPath) ? readFileSync(configPath, 'utf8') : '';
}

// lstat inspects the link itself: missing outputs are fine, but live and dangling
// links are both refused (existsSync follows links and misses dangling ones).
function refuseLink(target) {
  if (lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`Refusing linked output: ${target}`);
}

/**
 * Writes pom.xml and merged .mvn settings into the fixed reactor directory under
 * the repository root. Tests pass a private fixture root; the CLI takes no arguments.
 */
export function writeReactor({ root = repositoryRoot,
  moduleDirs = inventoryModules.map((module) => module.module_dir) } = {}) {
  const aggregatorDir = path.join(root, reactorDirectoryName);
  const mvnDir = path.join(aggregatorDir, '.mvn');
  for (const target of [aggregatorDir, mvnDir]) refuseLink(target);
  mkdirSync(mvnDir, { recursive: true });
  const pomPath = path.join(aggregatorDir, 'pom.xml');
  refuseLink(pomPath);
  writeFileSync(pomPath, aggregatorPom(moduleDirs, aggregatorDir, root));
  for (const file of configFiles) {
    const lines = mergeConfigLines(moduleDirs.map((moduleDir) => readModuleConfig(moduleDir, file, root)));
    const target = path.join(mvnDir, file);
    refuseLink(target);
    if (lines.length) writeFileSync(target, `${lines.join('\n')}\n`);
  }
  return pomPath;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    if (process.argv.length > 2) throw new Error('codeql-java-reactor.mjs takes no arguments');
    console.log(writeReactor());
  } catch (error) {
    console.error(`::error::${error.message}`);
    process.exitCode = 1;
  }
}
