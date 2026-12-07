import { useState } from 'react';
import { supabase, erroDoLink } from '../lib/supabase.js';

export default function Login() {
  const [modo, setModo] = useState('entrar'); // entrar | esqueci
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [erro, setErro] = useState(erroDoLink ? 'O link de troca de senha expirou ou já foi usado. Peça um novo em "Esqueci minha senha".' : '');
  const [aviso, setAviso] = useState('');
  const [enviando, setEnviando] = useState(false);

  async function entrar(e) {
    e.preventDefault();
    setEnviando(true);
    setErro('');
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password: senha });
    if (error) setErro(error.message === 'Invalid login credentials' ? 'E-mail ou senha incorretos.' : error.message);
    setEnviando(false);
  }

  async function enviarLink(e) {
    e.preventDefault();
    setEnviando(true);
    setErro('');
    setAviso('');
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: `${window.location.origin}/` });
    if (error) setErro(/rate limit|seconds/i.test(error.message) ? 'Muitos pedidos seguidos. Aguarde alguns minutos e tente de novo.' : error.message);
    else setAviso('Se o e-mail estiver cadastrado, enviamos um link para criar uma senha nova. Confira a caixa de entrada e o spam.');
    setEnviando(false);
  }

  function trocarModo(m) { setModo(m); setErro(''); setAviso(''); }

  return (
    <div className="login">
      <form className="login-caixa" onSubmit={modo === 'entrar' ? entrar : enviarLink}>
        <img src="/logo.png" alt="Ponto Certo Ferragens" className="login-logo" />
        <h1>{modo === 'entrar' ? 'Sistema de Gestão' : 'Esqueci minha senha'}</h1>
        {modo === 'esqueci' && <p className="login-dica">Digite o e-mail do seu usuário. Vamos mandar um link para você criar uma senha nova.</p>}
        <label className="campo">
          <span>E-mail</span>
          <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </label>
        {modo === 'entrar' && (
          <label className="campo">
            <span>Senha</span>
            <input type="password" autoComplete="current-password" value={senha} onChange={(e) => setSenha(e.target.value)} required />
          </label>
        )}
        {erro && <p className="login-erro" role="alert">{erro}</p>}
        {aviso && <p className="login-ok" role="status">{aviso}</p>}
        {modo === 'entrar'
          ? <button type="submit" className="btn btn-pri" disabled={enviando}>{enviando ? 'Entrando…' : 'Entrar'}</button>
          : <button type="submit" className="btn btn-pri" disabled={enviando}>{enviando ? 'Enviando…' : 'Enviar link'}</button>}
        <button type="button" className="login-link" onClick={() => trocarModo(modo === 'entrar' ? 'esqueci' : 'entrar')}>
          {modo === 'entrar' ? 'Esqueci minha senha' : 'Voltar para o login'}
        </button>
      </form>
    </div>
  );
}

/** Tela aberta pelo link do e-mail de troca de senha (sessão de recuperação já ativa). */
export function NovaSenha({ aoConcluir }) {
  const [senha, setSenha] = useState('');
  const [confirma, setConfirma] = useState('');
  const [erro, setErro] = useState('');
  const [enviando, setEnviando] = useState(false);

  async function salvar(e) {
    e.preventDefault();
    if (senha.length < 8) { setErro('A senha precisa ter pelo menos 8 caracteres.'); return; }
    if (senha !== confirma) { setErro('As duas senhas não são iguais.'); return; }
    setEnviando(true);
    setErro('');
    const { error } = await supabase.auth.updateUser({ password: senha });
    setEnviando(false);
    if (error) {
      setErro(/different from the old/i.test(error.message) ? 'A senha nova precisa ser diferente da anterior.' : error.message);
      return;
    }
    aoConcluir();
  }

  return (
    <div className="login">
      <form className="login-caixa" onSubmit={salvar}>
        <img src="/logo.png" alt="Ponto Certo Ferragens" className="login-logo" />
        <h1>Criar senha nova</h1>
        <label className="campo">
          <span>Senha nova (mín. 8)</span>
          <input type="password" autoComplete="new-password" minLength={8} value={senha} onChange={(e) => setSenha(e.target.value)} required autoFocus />
        </label>
        <label className="campo">
          <span>Repita a senha</span>
          <input type="password" autoComplete="new-password" minLength={8} value={confirma} onChange={(e) => setConfirma(e.target.value)} required />
        </label>
        {erro && <p className="login-erro" role="alert">{erro}</p>}
        <button type="submit" className="btn btn-pri" disabled={enviando}>{enviando ? 'Salvando…' : 'Salvar e entrar'}</button>
      </form>
    </div>
  );
}
