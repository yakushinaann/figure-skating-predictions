import { appendFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

const activeStatuses = new Set([
  'created', 'queued', 'build_in_progress', 'pre_deploy_in_progress', 'update_in_progress',
]);
const failedStatuses = new Set([
  'build_failed', 'pre_deploy_failed', 'update_failed', 'canceled', 'deactivated',
]);
const publicVersion = 'https://figure-skating-predictions.onrender.com/api/version';
const sha = process.env.GITHUB_SHA;

function required(name) {
  const value = process.env[name];
  if (!value?.trim()) throw new Error(`Missing ${name}.`);
  return value;
}

async function getJson(url, label, { token, body, transient = false } = {}) {
  let response;
  try {
    response = await fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: {
        Accept: 'application/json',
        ...(token && { Authorization: `Bearer ${token}` }),
        ...(body && { 'Content-Type': 'application/json' }),
      },
      body: body && JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    if (transient) return null;
    throw new Error(`${label}: request failed.`);
  }
  if (!response.ok) {
    await response.body?.cancel();
    if (transient && (response.status === 429 || response.status >= 500)) return null;
    throw new Error(`${label}: HTTP ${response.status}.`);
  }
  try {
    return await response.json();
  } catch {
    if (transient) return null;
    throw new Error(`${label}: invalid JSON response.`);
  }
}

async function deploy() {
  const serviceId = required('RENDER_SERVICE_ID');
  if (!/^srv-[a-z0-9]+$/.test(serviceId)) throw new Error('Invalid Render service ID.');
  const token = required('RENDER_API_KEY');
  const serviceUrl = `https://api.render.com/v1/services/${serviceId}`;
  const deploysUrl = `${serviceUrl}/deploys`;
  const activeDeploysUrl = new URL(deploysUrl);
  for (const status of activeStatuses) activeDeploysUrl.searchParams.append('status', status);
  const githubToken = required('GITHUB_TOKEN');
  const mainUrl = `${required('GITHUB_API_URL')}/repos/${required('GITHUB_REPOSITORY')}/git/ref/heads/main`;
  const deadline = Date.now() + 25 * 60_000;
  const service = await getJson(serviceUrl, 'Read Render service', { token });
  if (service.autoDeployTrigger !== 'off' || service.branch !== 'main') {
    throw new Error('Render must be linked to main with Auto-Deploy set to Off.');
  }

  // A canceled GitHub job or a timeout can leave its Render deploy running.
  while (true) {
    if (Date.now() >= deadline) throw new Error('Timed out waiting for Render to become idle.');
    const deploys = await getJson(activeDeploysUrl, 'List active Render deploys', { token, transient: true });
    if (deploys && !Array.isArray(deploys)) throw new Error('Invalid Render deploy list.');
    if (deploys?.length === 0) break;
    await delay(10_000);
  }

  const main = await getJson(mainUrl, 'Read main ref', { token: githubToken });
  if (!/^[a-f0-9]{40}$/.test(main.object?.sha ?? '')) throw new Error('Invalid main SHA.');
  if (main.object.sha !== sha) {
    console.log(`Skipping ${sha}: main has moved to ${main.object.sha}.`);
    return;
  }

  // A lost POST response is ambiguous. Do not retry and create a second deploy.
  const created = await getJson(deploysUrl, 'Trigger Render deploy', { token, body: { commitId: sha } });
  const id = created.id;
  if (!/^dep-[a-z0-9]+$/.test(id ?? '')) throw new Error('Render did not return a deploy ID.');
  console.log(`Waiting for Render deploy ${id} at ${sha}.`);

  while (Date.now() < deadline) {
    const current = await getJson(`${deploysUrl}/${id}`, 'Read Render deploy', { token, transient: true });
    if (current) {
      if (current.id !== id || current.commit?.id !== sha) {
        throw new Error('Render returned a different deploy ID or commit SHA.');
      }
      if (current.status === 'live') {
        console.log(`Render deploy ${id} is live at ${sha}.`);
        await appendFile(required('GITHUB_OUTPUT'), 'deployed=true\n');
        return;
      }
      if (failedStatuses.has(current.status)) throw new Error(`Render deploy ${id}: ${current.status}.`);
      if (!activeStatuses.has(current.status)) throw new Error('Unrecognized Render deploy status.');
    }
    await delay(10_000);
  }
  throw new Error(`Timed out waiting for Render deploy ${id}.`);
}

async function verifyVersion(beforeSmoke) {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    const version = await getJson(publicVersion, 'Read public version', { transient: true });
    if (version?.sha === sha) {
      console.log(`Public application reports ${sha}.`);
      return;
    }
    if (version && !beforeSmoke) throw new Error('Public SHA changed during the smoke test.');
    await delay(5_000);
  }
  throw new Error(`Public application did not report the expected SHA ${sha}.`);
}

try {
  if (!/^[a-f0-9]{40}$/.test(sha ?? '')) throw new Error('Invalid GITHUB_SHA.');
  switch (process.argv[2]) {
    case 'deploy': await deploy(); break;
    case 'verify-before': await verifyVersion(true); break;
    case 'verify-after': await verifyVersion(false); break;
    default: throw new Error('Expected deploy, verify-before or verify-after.');
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
