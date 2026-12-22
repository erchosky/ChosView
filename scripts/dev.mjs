#!/usr/bin/env node
// Development orchestrator: PostgreSQL (Docker) + forensic engine + collector + web, with prefixed logs.
// Usage: pnpm dev            (real adapters, credentials from .env)
//        pnpm dev -- --sim   (SIMULATED platforms against the chosview_sim database)
//        pnpm dev -- --sim --history   (same, with 48 h of past sessions already recorded)
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const sim = process.argv.includes('--sim');
const history = sim && process.argv.includes('--history');
if (!existsSync('.env')) {
  console.error('Missing .env — run scripts/setup.sh (or setup.ps1) first, or copy .env.example.');
  process.exit(1);
}
const env = { ...process.env };
for (const line of readFileSync('.env', 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
  if (m && env[m[1]] === undefined) env[m[1]] = m[2].replace(/^"(.*)"$/, '$1');
}
if (sim) {
  env.CHOSVIEW_SIMULATED_PLATFORMS = 'true';
  env.DATABASE_URL = env.DATABASE_URL.replace(/\/[^/]+$/, '/chosview_sim');
}

const shell = process.platform === 'win32';
const up = spawnSync('docker', ['compose', 'up', '-d', ...(history ? ['--wait'] : []), 'postgres'], {
  stdio: 'inherit',
  shell,
});
if (up.status !== 0) console.warn('docker compose failed: make sure PostgreSQL is reachable at DATABASE_URL');
if (sim) {
  spawnSync(
    'docker',
    ['compose', 'exec', '-T', 'postgres', 'psql', '-U', 'chosview', '-c', 'CREATE DATABASE chosview_sim'],
    { stdio: 'ignore', shell },
  );
}

if (history) {
  // Before the collector starts: each channel allows a single live session.
  spawnSync('node', ['--import', 'tsx', 'scripts/seed-history.ts'], {
    env: { ...env, LOG_LEVEL: 'warn' },
    stdio: 'inherit',
    shell,
  });
}

const procs = [
  [
    'engine',
    'uv',
    ['run', 'uvicorn', 'chosview_forensics.app:app', '--port', '8000', '--reload'],
    'services/forensic-engine',
  ],
  ['collector', 'pnpm', ['--filter', '@chosview/collector', 'dev'], '.'],
  ['web', 'pnpm', ['--filter', '@chosview/web', 'dev'], '.'],
];
const colors = { engine: 36, collector: 35, web: 33 };
const children = procs.map(([name, cmd, args, cwd]) => {
  const child = spawn(cmd, args, { cwd, env, shell });
  const tag = `\x1b[${colors[name]}m${name.padEnd(9)}\x1b[0m`;
  const pipe = (s) =>
    s.on('data', (d) =>
      d
        .toString()
        .split('\n')
        .filter(Boolean)
        .forEach((l) => console.log(`${tag} ${l}`)),
    );
  pipe(child.stdout);
  pipe(child.stderr);
  child.on('exit', (code) => console.log(`${tag} exited (${code})`));
  return child;
});
if (sim) {
  setTimeout(
    () => spawn('node', ['--import', 'tsx', 'scripts/seed-simulated.ts'], { env, stdio: 'inherit', shell }),
    8000,
  );
}
const stop = () => {
  for (const c of children) c.kill('SIGTERM');
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
console.log(
  `ChosView dev: http://localhost:3000 ${sim ? '(SIMULATED platforms, database chosview_sim)' : ''}`,
);
