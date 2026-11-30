#!/usr/bin/env node
/**
 * Release guard: the shipped renderer must talk to the Scalmo Supabase desk.
 * Empty GitHub secrets previously produced a local-only build, so this checks
 * the actual Vite output instead of trusting the source.
 */
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const assets = `${root}/dist/assets`;
const files = (await readdir(assets)).filter((name) => name.endsWith('.js'));
let source = '';
for (const file of files) source += await readFile(`${assets}/${file}`, 'utf8');

const checks = [];
const check = (name, ok, detail = '') => {
  checks.push({ name, ok, detail });
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${!ok && detail ? `: ${detail}` : ''}`);
};

check('renderer carries the Scalmo desk URL', source.includes('dgqnpppmktapvubqdaau.supabase.co'));
check('renderer carries the publishable key', /sb_publishable_[A-Za-z0-9_]{16,}/.test(source));
check('no device-account sign-in copy', !/No account exists for this email|No offline account found|Local account/i.test(source));
check('document title is Scalmo', (await readFile(`${root}/dist/index.html`, 'utf8')).includes('<title>Scalmo</title>'));

const electron = await readFile(`${root}/electron/main.cjs`, 'utf8');
check('desktop window is titled Scalmo', /title:\s*'Scalmo'/.test(electron));
check('desktop ignores page title overrides', electron.includes("'page-title-updated'"));

const failed = checks.filter((entry) => !entry.ok);
console.log(failed.length ? `\n✗ cloud checks failed (${failed.length})` : '\n✓ cloud checks passed');
if (failed.length) process.exitCode = 1;
