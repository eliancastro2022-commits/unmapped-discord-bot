// O GitHub roda isto depois dos testes: acha o bot na hospedagem e o reinicia, e ao reiniciar ele puxa a versão nova.
// A chave só precisa dos escopos deployments:read e deployments:power.
import { pathToFileURL } from 'node:url';

export async function update({ key, repo, api = 'https://bot-hosting.net/api/v1', say = console.log }) {
  if (!key) return say('Ainda sem a chave BOT_HOSTING_KEY: os testes passaram, mas o bot não foi reiniciado.');
  const call = async (path, body) => {
    const answer = await fetch(api + path, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${key}`, ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(90_000) });
    const data = await answer.json().catch(() => ({}));
    if (!answer.ok) throw new Error(`bot-hosting.net respondeu ${answer.status}: ${data.error?.message ?? 'sem explicação'}`);
    return data;
  };
  let found, git;
  for (const one of (await call('/deployments?brief=true')).deployments) {
    git = await call(`/deployments/${one.id}/git`);
    if (git.linked && git.repo?.toLowerCase() === repo.toLowerCase()) { found = one; break; }
  }
  if (!found) throw new Error(`Nenhum bot da hospedagem está ligado ao repositório ${repo}.`);
  if (!git.autoPull) throw new Error('Ligue "Auto-pull at restart" na aba GitHub da hospedagem. Sem isso o bot reinicia com a versão antiga.');
  const { state, logs = [], hint } = await call(`/deployments/${found.id}/power`, { action: 'restart', waitSeconds: 60 }), text = logs.join('\n');
  say(logs.slice(-20).join('\n'));
  if (state !== 'running' || !/Ligado em|ainda não está em nenhum servidor/.test(text)) throw new Error(`O bot reiniciou, mas não confirmou que ligou (estado: ${state}). ${hint ?? 'Veja a aba Console.'}`);
  say(`Pronto: "${found.name}" reiniciou e está ligado.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  await update({ key: process.env.BOT_HOSTING_KEY?.trim(), repo: process.env.GITHUB_REPOSITORY }).catch((error) => { console.error(`::error::${error.message}`); process.exitCode = 1; });
}
