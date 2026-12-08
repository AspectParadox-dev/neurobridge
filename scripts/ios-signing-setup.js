/**
 * ios-signing-setup.js — one-time Apple signing setup for the TestFlight build, done
 * entirely from Windows through the App Store Connect API. Run via ios_signing_setup.bat.
 *
 * What it does:
 *   1. Registers the app ID com.aspectparadox.neurobridge (if missing) and turns on the
 *      Hotspot + Wi-Fi Information capabilities the glasses camera needs
 *   2. Creates an Apple Distribution certificate (private key generated locally with OpenSSL)
 *   3. Creates an App Store provisioning profile for the app
 *   4. Checks the app record exists in App Store Connect (needed for TestFlight uploads)
 *   5. Stores everything the cloud build needs as encrypted GitHub Actions secrets
 *
 * Local copies are kept in outputs/neurobridge/signing/ (git-ignored). Treat that folder
 * like a password: it holds the certificate's private key.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const readline = require('readline');
const { execFileSync, execSync } = require('child_process');

const BUNDLE_ID = 'com.aspectparadox.neurobridge';
const APP_NAME = 'NeuroBridge';
const PROFILE_NAME = 'NeuroBridge App Store';
const CAPABILITIES = ['HOT_SPOT', 'ACCESS_WIFI_INFORMATION'];
const ASC = 'https://api.appstoreconnect.apple.com/v1';

const REPO_ROOT = path.resolve(__dirname, '..');
const SIGNING_DIR = path.join(REPO_ROOT, 'signing');
const ENV_FILE = path.join(REPO_ROOT, 'NeuroBridgeApp', '.env');

// ── Small helpers ──────────────────────────────────────────────────────────

const say = (msg = '') => console.log(msg);
const step = msg => console.log(`\n▶ ${msg}`);

function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(resolve => rl.question(question, answer => { rl.close(); resolve(answer.trim()); }));
}

function findOpenSSL() {
  const candidates = [
    'openssl',
    'C:\\Program Files\\Git\\usr\\bin\\openssl.exe',
    'C:\\Program Files\\Git\\mingw64\\bin\\openssl.exe',
  ];
  for (const candidate of candidates) {
    try {
      execFileSync(candidate, ['version'], { stdio: 'pipe' });
      return candidate;
    } catch (_) { /* try next */ }
  }
  throw new Error('OpenSSL not found. It ships with Git for Windows — install Git from git-scm.com.');
}

function readEnvFile(file) {
  if (!fs.existsSync(file)) return {};
  const out = {};
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    const value = m ? m[2].trim().replace(/^["']|["']$/g, '') : '';
    // .env.example placeholders (your_openai_api_key_here) count as missing.
    if (m && !/^your_.*_here$/.test(value)) out[m[1]] = value;
  }
  return out;
}

// ── App Store Connect API ──────────────────────────────────────────────────

function makeJwt({ keyId, issuerId, privateKey }) {
  const b64url = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64url({ alg: 'ES256', kid: keyId, typ: 'JWT' })}.${b64url({
    iss: issuerId, iat: now, exp: now + 15 * 60, aud: 'appstoreconnect-v1',
  })}`;
  const signature = crypto.sign('sha256', Buffer.from(unsigned), { key: privateKey, dsaEncoding: 'ieee-p1363' });
  return `${unsigned}.${signature.toString('base64url')}`;
}

function ascClient(credentials) {
  return async function asc(method, urlPath, body) {
    const res = await fetch(`${ASC}${urlPath}`, {
      method,
      headers: { Authorization: `Bearer ${makeJwt(credentials)}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    const json = text ? JSON.parse(text) : {};
    if (!res.ok) {
      const detail = (json.errors || []).map(e => `${e.title}: ${e.detail}`).join(' | ') || text;
      const err = new Error(`App Store Connect ${method} ${urlPath} → ${res.status}: ${detail}`);
      err.status = res.status;
      throw err;
    }
    return json;
  };
}

// ── GitHub secrets ─────────────────────────────────────────────────────────

function githubFromRemote() {
  const remote = execSync('git remote get-url origin', { cwd: REPO_ROOT }).toString().trim();
  const m = remote.match(/^https:\/\/([^@]+)@github\.com\/([^/]+)\/([^/]+?)(\.git)?$/);
  if (!m) throw new Error('Could not read a GitHub token from the git remote. Run update_github_token.bat first.');
  const token = m[1].includes(':') ? m[1].split(':').pop() : m[1];
  return { token, api: `https://api.github.com/repos/${m[2]}/${m[3]}` };
}

async function putSecrets(secrets) {
  const sodium = require('libsodium-wrappers');
  await sodium.ready;
  const { token, api } = githubFromRemote();
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'neurobridge-signing-setup',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  const keyRes = await fetch(`${api}/actions/secrets/public-key`, { headers });
  if (!keyRes.ok) throw new Error(`GitHub refused to share the secrets key (${keyRes.status}). The token needs the "repo" permission.`);
  const { key, key_id } = await keyRes.json();
  const publicKey = sodium.from_base64(key, sodium.base64_variants.ORIGINAL);

  for (const [name, value] of Object.entries(secrets)) {
    if (!value) { say(`   – ${name}: skipped (no value)`); continue; }
    const sealed = sodium.crypto_box_seal(sodium.from_string(value), publicKey);
    const res = await fetch(`${api}/actions/secrets/${name}`, {
      method: 'PUT',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ encrypted_value: sodium.to_base64(sealed, sodium.base64_variants.ORIGINAL), key_id }),
    });
    if (!res.ok) throw new Error(`Saving GitHub secret ${name} failed (${res.status}).`);
    say(`   ✓ ${name}`);
  }
}

// ── Main ───────────────────────────────────────────────────────────────────

async function main() {
  say('NeuroBridge — one-time Apple signing setup');
  say('==========================================');
  say('You need an App Store Connect API key with the Admin role:');
  say('  appstoreconnect.apple.com > Users and Access > Integrations > App Store Connect API');
  say('  > Team Keys > + (Access: Admin) > Download the AuthKey_XXXXXXXXXX.p8 file.');
  say('The same page shows the Issuer ID above the key list.\n');

  let p8Path = process.argv[2] || await ask('Drag the AuthKey_....p8 file into this window and press Enter: ');
  p8Path = p8Path.replace(/^["']|["']$/g, '');
  if (!fs.existsSync(p8Path)) throw new Error(`File not found: ${p8Path}`);
  const privateKey = fs.readFileSync(p8Path, 'utf8');
  const keyIdFromName = (path.basename(p8Path).match(/AuthKey_([A-Z0-9]+)\.p8/i) || [])[1];
  const keyId = keyIdFromName || await ask('Key ID (10 characters): ');
  const issuerId = process.argv[3] || await ask('Issuer ID (looks like 57246542-96fe-1a63-e053-0824d011072a): ');

  const asc = ascClient({ keyId, issuerId, privateKey });
  fs.mkdirSync(SIGNING_DIR, { recursive: true });

  // 1. App ID + capabilities
  step(`App ID ${BUNDLE_ID}`);
  let bundle = (await asc('GET', `/bundleIds?filter[identifier]=${BUNDLE_ID}&limit=5`)).data
    .find(b => b.attributes.identifier === BUNDLE_ID);
  if (!bundle) {
    bundle = (await asc('POST', '/bundleIds', {
      data: { type: 'bundleIds', attributes: { identifier: BUNDLE_ID, name: APP_NAME, platform: 'IOS' } },
    })).data;
    say('   ✓ registered');
  } else {
    say('   ✓ already registered');
  }
  for (const capabilityType of CAPABILITIES) {
    try {
      await asc('POST', '/bundleIdCapabilities', {
        data: {
          type: 'bundleIdCapabilities',
          attributes: { capabilityType },
          relationships: { bundleId: { data: { type: 'bundleIds', id: bundle.id } } },
        },
      });
      say(`   ✓ ${capabilityType} enabled`);
    } catch (err) {
      if (err.status === 409) say(`   ✓ ${capabilityType} already enabled`);
      else throw err;
    }
  }

  // 2. Distribution certificate
  step('Apple Distribution certificate');
  const openssl = findOpenSSL();
  const keyPem = path.join(SIGNING_DIR, 'distribution_key.pem');
  const csrPem = path.join(SIGNING_DIR, 'distribution.csr');
  execFileSync(openssl, ['req', '-new', '-newkey', 'rsa:2048', '-nodes', '-keyout', keyPem, '-out', csrPem,
    '-subj', `/CN=${APP_NAME} Distribution/emailAddress=noreply@example.com`], { stdio: 'pipe' });
  const csrContent = fs.readFileSync(csrPem, 'utf8');
  let certificate;
  try {
    certificate = (await asc('POST', '/certificates', {
      data: { type: 'certificates', attributes: { certificateType: 'DISTRIBUTION', csrContent } },
    })).data;
  } catch (err) {
    if (err.status === 409) {
      throw new Error('Apple says this account already has the maximum number of distribution certificates.\n' +
        'Revoke an unused one at developer.apple.com > Certificates, then run this again.');
    }
    throw err;
  }
  const cerPath = path.join(SIGNING_DIR, 'distribution.cer');
  const certPem = path.join(SIGNING_DIR, 'distribution_cert.pem');
  fs.writeFileSync(cerPath, Buffer.from(certificate.attributes.certificateContent, 'base64'));
  execFileSync(openssl, ['x509', '-inform', 'DER', '-in', cerPath, '-out', certPem], { stdio: 'pipe' });
  const p12Password = crypto.randomBytes(18).toString('base64url');
  const p12Path = path.join(SIGNING_DIR, 'distribution.p12');
  // 3DES/SHA1 so the macOS keychain on the build machine can import it.
  execFileSync(openssl, ['pkcs12', '-export', '-inkey', keyPem, '-in', certPem, '-out', p12Path,
    '-name', 'Apple Distribution', '-passout', `pass:${p12Password}`,
    '-keypbe', 'PBE-SHA1-3DES', '-certpbe', 'PBE-SHA1-3DES', '-macalg', 'sha1'], { stdio: 'pipe' });
  say(`   ✓ created (expires ${certificate.attributes.expirationDate?.slice(0, 10) || 'in a year'})`);

  // 3. Provisioning profile (replace any older one with the same name)
  step(`Provisioning profile "${PROFILE_NAME}"`);
  const existing = (await asc('GET', `/profiles?filter[name]=${encodeURIComponent(PROFILE_NAME)}&limit=10`)).data;
  for (const old of existing) {
    await asc('DELETE', `/profiles/${old.id}`);
    say('   – removed the previous profile');
  }
  const profile = (await asc('POST', '/profiles', {
    data: {
      type: 'profiles',
      attributes: { name: PROFILE_NAME, profileType: 'IOS_APP_STORE' },
      relationships: {
        bundleId: { data: { type: 'bundleIds', id: bundle.id } },
        certificates: { data: [{ type: 'certificates', id: certificate.id }] },
      },
    },
  })).data;
  const profileBytes = Buffer.from(profile.attributes.profileContent, 'base64');
  fs.writeFileSync(path.join(SIGNING_DIR, 'NeuroBridge_AppStore.mobileprovision'), profileBytes);
  const teamMatch = profileBytes.toString('latin1')
    .match(/<key>TeamIdentifier<\/key>\s*<array>\s*<string>([A-Z0-9]+)<\/string>/);
  if (!teamMatch) throw new Error('Could not read the Team ID from the new profile.');
  const teamId = teamMatch[1];
  say(`   ✓ created (Team ID ${teamId})`);

  // 4. App record
  step('App record in App Store Connect');
  const apps = (await asc('GET', `/apps?filter[bundleId]=${BUNDLE_ID}&limit=5`)).data;
  const appReady = apps.length > 0;
  if (appReady) {
    say(`   ✓ found "${apps[0].attributes.name}"`);
  } else {
    say('   ! Not created yet. TestFlight uploads need it — this is the one step Apple only allows in the browser:');
    say('     appstoreconnect.apple.com > Apps > + > New App');
    say('       Platform: iOS   Name: NeuroBridge (or "NeuroBridge Assist" if taken)');
    say(`       Bundle ID: ${BUNDLE_ID}   SKU: neurobridge   Language: English (U.S.)`);
  }

  // 5. GitHub secrets
  step('Saving secrets to GitHub (encrypted)');
  const env = readEnvFile(ENV_FILE);
  await putSecrets({
    APPLE_TEAM_ID: teamId,
    ASC_KEY_ID: keyId,
    ASC_ISSUER_ID: issuerId,
    ASC_KEY_P8_BASE64: Buffer.from(privateKey).toString('base64'),
    IOS_DIST_CERT_P12_BASE64: fs.readFileSync(p12Path).toString('base64'),
    IOS_DIST_CERT_PASSWORD: p12Password,
    IOS_PROFILE_BASE64: profileBytes.toString('base64'),
    ANTHROPIC_API_KEY: env.ANTHROPIC_API_KEY,
    OPENAI_API_KEY: env.OPENAI_API_KEY,
  });
  if (!env.ANTHROPIC_API_KEY || !env.OPENAI_API_KEY) {
    say('   ! ANTHROPIC_API_KEY / OPENAI_API_KEY were not found in NeuroBridgeApp/.env.');
    say('     Add them there and run this again, or the TestFlight build will stop at the secrets check.');
  }
  fs.writeFileSync(path.join(SIGNING_DIR, 'README.txt'),
    'Apple signing files for NeuroBridge, created by ios_signing_setup.bat.\n' +
    'distribution_key.pem is the certificate private key — never share or commit this folder.\n' +
    `p12 password: ${p12Password}\nTeam ID: ${teamId}\n`);

  say('\n==========================================');
  say(appReady
    ? 'Done. Double-click build_ios.bat to build and upload to TestFlight.'
    : 'Almost done. Create the app record (see above), then double-click build_ios.bat.');
}

if (require.main === module) {
  main().catch(err => {
    console.error(`\n✗ ${err.message}`);
    process.exit(1);
  });
}

module.exports = { makeJwt, findOpenSSL, readEnvFile };
