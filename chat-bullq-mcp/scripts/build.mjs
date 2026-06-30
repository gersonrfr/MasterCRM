import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import ts from 'typescript';

const rootDir = process.cwd();
const configPath = path.join(rootDir, 'tsconfig.json');
const configFile = ts.readConfigFile(configPath, ts.sys.readFile);

if (configFile.error) {
  const message = ts.flattenDiagnosticMessageText(configFile.error.messageText, '\n');
  console.error(message);
  process.exit(1);
}

const parsed = ts.parseJsonConfigFileContent(configFile.config, ts.sys, rootDir);
const compilerOptions = {
  ...parsed.options,
  module: ts.ModuleKind.ES2022,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  declaration: false,
  declarationMap: false,
  sourceMap: false,
};

async function ensureCleanOutDir(outDir) {
  await fs.rm(outDir, { recursive: true, force: true });
  await fs.mkdir(outDir, { recursive: true });
}

function outputPathFor(fileName) {
  const relative = path.relative(parsed.options.rootDir ?? path.join(rootDir, 'src'), fileName);
  return path.join(parsed.options.outDir ?? path.join(rootDir, 'dist'), relative).replace(/\.ts$/, '.js');
}

function printDiagnostics(diagnostics) {
  if (!diagnostics.length) return;
  const host = {
    getCanonicalFileName: (fileName) => fileName,
    getCurrentDirectory: () => rootDir,
    getNewLine: () => '\n',
  };
  console.error(ts.formatDiagnosticsWithColorAndContext(diagnostics, host));
}

await ensureCleanOutDir(parsed.options.outDir ?? path.join(rootDir, 'dist'));

let hasError = false;

for (const fileName of parsed.fileNames) {
  const source = await fs.readFile(fileName, 'utf8');
  const result = ts.transpileModule(source, {
    compilerOptions,
    fileName,
    reportDiagnostics: true,
  });
  const diagnostics = result.diagnostics ?? [];
  printDiagnostics(diagnostics);
  if (diagnostics.some((diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error)) {
    hasError = true;
  }

  const outFile = outputPathFor(fileName);
  await fs.mkdir(path.dirname(outFile), { recursive: true });
  await fs.writeFile(outFile, result.outputText);
}

if (hasError) process.exit(1);

console.log(`Built ${parsed.fileNames.length} files into ${path.relative(rootDir, parsed.options.outDir ?? 'dist')}`);
