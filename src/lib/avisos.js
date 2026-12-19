// Avisos no aparelho (Web Push) para quem é responsável por entregas. O service worker (public/sw.js) mostra a notificação
// mesmo com o ERP fechado. iPhone/iPad: só funciona com o ERP adicionado à tela de início (iOS 16.4+), aberto por lá.
import { api } from './supabase.js';

export const pushSuportado = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
export const ehIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const ehAppInstalado = () => window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;

// toque na notificação com o ERP já aberto e o navegador sem client.navigate(): o service worker pede para trocar de tela
if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', (ev) => {
    if (ev.data?.tipo === 'abrir' && new URL(ev.data.url).origin === window.location.origin) window.location.href = ev.data.url;
  });
}

function chaveParaBytes(base64) {
  const b = (base64 + '='.repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
}

async function registro() {
  return (await navigator.serviceWorker.getRegistration('/')) || navigator.serviceWorker.register('/sw.js', { scope: '/' });
}

/** 'indisponivel' | 'precisa-instalar' (iPhone fora da tela de início) | 'bloqueado' | 'ativo' | 'inativo' */
export async function situacaoAvisos() {
  if (!pushSuportado()) return ehIos() && !ehAppInstalado() ? 'precisa-instalar' : 'indisponivel';
  if (Notification.permission === 'denied') return 'bloqueado';
  const reg = await navigator.serviceWorker.getRegistration('/');
  const insc = reg && (await reg.pushManager.getSubscription());
  if (insc && Notification.permission === 'granted') {
    // reenvia a inscrição (o servidor pode ter apagado, ou outro usuário entrou neste aparelho)
    api('avisos', { corpo: { acao: 'inscrever', inscricao: insc.toJSON(), aparelho: navigator.userAgent } }).catch(() => {});
    return 'ativo';
  }
  return 'inativo';
}

/** Pede permissão e inscreve este aparelho. Precisa ser chamado num clique (exigência do navegador). */
export async function ativarAvisos() {
  if (!pushSuportado()) throw new Error(ehIos() ? 'No iPhone, adicione o ERP à tela de início (Compartilhar → Adicionar à Tela de Início) e abra por lá.' : 'Este navegador não recebe notificações.');
  const permissao = await Notification.requestPermission();
  if (permissao !== 'granted') throw new Error('As notificações foram bloqueadas. Libere nas configurações do navegador para este site.');
  const { configurado, chave } = await api('avisos', { metodo: 'GET' });
  if (!configurado || !chave) throw new Error('Os avisos ainda não foram configurados no servidor (chaves VAPID).');
  const reg = await registro();
  await navigator.serviceWorker.ready;
  let insc = await reg.pushManager.getSubscription();
  // inscrição feita com outra chave (servidor trocou as chaves): refaz
  const atual = insc?.options?.applicationServerKey;
  if (insc && atual && btoa(String.fromCharCode(...new Uint8Array(atual))).replace(/=+$/, '') !== btoa(String.fromCharCode(...chaveParaBytes(chave))).replace(/=+$/, '')) {
    await insc.unsubscribe(); insc = null;
  }
  if (!insc) insc = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: chaveParaBytes(chave) });
  await api('avisos', { corpo: { acao: 'inscrever', inscricao: insc.toJSON(), aparelho: navigator.userAgent } });
}

export async function desativarAvisos() {
  const reg = pushSuportado() && (await navigator.serviceWorker.getRegistration('/'));
  const insc = reg && (await reg.pushManager.getSubscription());
  if (!insc) return;
  await api('avisos', { corpo: { acao: 'cancelar', endpoint: insc.endpoint } }).catch(() => {});
  await insc.unsubscribe();
}

export const testarAvisos = () => api('avisos', { corpo: { acao: 'testar' } });
