# Tela Compartilhada

App web para compartilhar tela com os amigos: salas fixas, login, chat salvo, voz e várias telas ao mesmo tempo.
O vídeo vai **direto de um PC para o outro** (WebRTC). O Supabase cuida de login, salas, chat e de "apresentar" os PCs.

## 1. Criar o projeto no Supabase
1. Em https://supabase.com, crie um projeto (o plano grátis serve).
2. Vá em **SQL Editor → New query**, cole todo o `supabase.sql` e clique em **Run**.
3. Vá em **Authentication → Sign In / Providers → Email**:
   - Para facilitar entre amigos, desligue **Confirm email** (assim a conta funciona na hora).
4. Vá em **Project Settings → API** e copie a **Project URL** e a **anon / publishable key**.

## 2. Configurar
Abra o `config.js` e cole a URL e a chave nos lugares indicados.

## 3. Publicar na Vercel
Na pasta do projeto: `vercel deploy --prod` (ou arraste a pasta no painel da Vercel).
Depois, no Supabase, em **Authentication → URL Configuration**, coloque o endereço da Vercel em **Site URL**.

> Para testar no PC antes: `npx serve .` dentro da pasta e abra http://localhost:3000 em duas janelas
> (uma normal e uma anônima, com contas diferentes).

## Como usar
- Crie uma sala e mande o link (clique no código no topo da sala) para os amigos.
- **Compartilhar tela**: escolha a qualidade antes (ou troque no meio). Para áudio do jogo/filme,
  escolha *Tela inteira* e marque *Compartilhar áudio do sistema* (Chrome/Edge no Windows).
- **Microfone**: botão ou tecla **M**. O avatar acende em verde quando a pessoa fala.
- Em cada tela: 🔊 som, ⤢ destacar, ⛶ tela cheia (ou clique duplo).
- Mais de um pode compartilhar ao mesmo tempo; as telas aparecem lado a lado.

## Se alguém não conseguir ver a tela
Acontece com internet 4G ou com CGNAT. A solução é um servidor TURN:
adicione no `ICE_SERVERS` do `config.js` (há um exemplo comentado lá).

## Arquivos
| Arquivo | O que é |
|---|---|
| `index.html` | Estrutura das telas (login, salas, sala) |
| `style.css` | Visual |
| `app.js` | Toda a lógica (login, salas, chat, WebRTC) |
| `config.js` | Seus dados do Supabase e qualidades de vídeo |
| `supabase.sql` | Tabelas, funções e regras de segurança do banco |
