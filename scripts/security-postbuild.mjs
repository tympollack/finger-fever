import fs from 'node:fs';
import path from 'node:path';
import {
  auditPublicEnv,
  buildSecurityHeaders,
  createSunshadeCspDirectives,
  renderCloudflarePagesHeaders,
  resolveDeploymentEnvironment,
  scanTextForExposedSecrets,
} from '@digitalcanopy/security';

const distDir = path.resolve(process.cwd(), 'dist');
const hasExplicitEnv = Boolean(
  process.env.NEXT_PUBLIC_ENVIRONMENT ||
    process.env.DEPLOYMENT_ENV ||
    process.env.APP_ENV ||
    process.env.VERCEL_ENV ||
    process.env.NODE_ENV
);
const env = hasExplicitEnv ? resolveDeploymentEnvironment(process.env) : 'production';

// 1. Audit public environment variables for accidentally exposed secrets
const envFindings = auditPublicEnv(process.env, {
  publicPrefixes: ['VITE_'],
});
const envCritical = envFindings.filter((f) => f.severity === 'critical' || f.severity === 'high');
if (envCritical.length > 0) {
  console.error('[security] Public env exposure findings:', envCritical);
  process.exit(1);
}

// 2. Generate Cloudflare Pages dist/_headers with canonical SunShade CSP
const csp = createSunshadeCspDirectives({
  environment: env,
  allowInlineStyles: true,
  additionalConnectSrc: [
    'https://*.supabase.co',
    'https://hub.sunshade.icu',
    'https://links.sunshade.icu',
  ],
  additionalImgSrc: ['https://*.sunshade.icu', 'https://*.r2.dev', 'data:'],
  additionalMediaSrc: ['https://*.sunshade.icu', 'https://*.r2.dev'],
});

const headers = buildSecurityHeaders({
  environment: env,
  csp,
  frameOptions: 'DENY',
});

const jsonEndpointHeaders = [
  { key: 'Content-Type', value: 'application/json; charset=utf-8' },
  { key: 'Cache-Control', value: 'no-store' },
];

const renderedHeaders = renderCloudflarePagesHeaders([
  { source: '/*', headers },
  { source: '/api/health', headers: jsonEndpointHeaders },
  { source: '/version.json', headers: jsonEndpointHeaders },
]);

fs.mkdirSync(distDir, { recursive: true });
fs.writeFileSync(path.join(distDir, '_headers'), renderedHeaders, 'utf8');
console.log('[security] Wrote dist/_headers');

// 3. Scan built JS bundles for accidentally embedded high-confidence secrets
const assetsDir = path.join(distDir, 'assets');
if (fs.existsSync(assetsDir)) {
  let secretCount = 0;
  for (const entry of fs.readdirSync(assetsDir)) {
    if (!entry.endsWith('.js')) continue;
    const filePath = path.join(assetsDir, entry);
    const text = fs.readFileSync(filePath, 'utf8');
    const findings = scanTextForExposedSecrets(text);
    const severe = findings.filter((f) => f.severity === 'critical' || f.severity === 'high');
    if (severe.length > 0) {
      console.error(`[security] Secret exposure detected in dist/assets/${entry}:`, severe);
      secretCount += severe.length;
    }
  }
  if (secretCount > 0) {
    process.exit(1);
  }
  console.log('[security] Bundle secret scan passed (0 severe findings)');
}
