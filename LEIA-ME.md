# Orbyt

App web no estilo comunidade: cada **comunidade** tem **canais de texto** (chat salvo) e **canais de voz**
(voz + compartilhar tela, com várias telas ao mesmo tempo).
O vídeo vai **direto de um PC para o outro** (WebRTC). O Supabase cuida de login, comunidades, chat e de "apresentar" os PCs.

## 1. Criar o projeto no Supabase
1. Em https://supabase.com, crie um projeto (o plano grátis serve).
2. Vá em **SQL Editor → New query**, cole todo o `supabase.sql` e clique em **Run**.
   Depois faça o mesmo com o `atualizacao-v3.sql` (cria os canais) o `atualizacao-v4.sql` (foto de perfil) o `atualizacao-v5.sql` (foto da comunidade) o `atualizacao-v6.sql` (imagens no chat) o `atualizacao-v7.sql` (apagar mensagens) o `atualizacao-v8.sql` (responder, editar e reagir), o `atualizacao-v9.sql` (garante que ninguém vê comunidade de que não é membro), o `atualizacao-v10.sql` (mensagens diretas), o `atualizacao-v11.sql` (fixar mensagens), o `atualizacao-v12.sql` (soundboard) e o `atualizacao-v13.sql` (cargos e permissões).
   > **Já usava a versão antiga (salas)?** Rode só o `atualizacao-v3.sql`, o `atualizacao-v4.sql`, o `atualizacao-v5.sql`, o `atualizacao-v6.sql`, o `atualizacao-v7.sql`, o `atualizacao-v8.sql`, o `atualizacao-v9.sql`, o `atualizacao-v10.sql`, o `atualizacao-v11.sql`, o `atualizacao-v12.sql` e o `atualizacao-v13.sql`. Cada sala vira uma comunidade
   > com o canal de texto `geral` (com todo o chat antigo) e o canal de voz `Geral`.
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
- As **comunidades** ficam na barra da esquerda. Crie no **+** ou entre com um código de convite (ícone de bússola).
- Clique no nome da comunidade (no topo do painel) para convidar, criar canais de texto/voz, renomear, apagar ou sair.
  O dono também renomeia/apaga cada canal passando o mouse sobre ele.
- **Canal de texto**: chat salvo. **Canal de voz**: clique nele para entrar. Quem está em cada canal aparece embaixo dele.
  Enquanto ninguém transmite, você continua no último canal de texto (com a voz conectada); quando alguém
  compartilha a tela, o app mostra as telas sozinho e volta pro chat quando a transmissão acaba.
- Na chamada: microfone (tecla **M**), ensurdecer, qualidade, **Compartilhar tela**, **volume geral** e desconectar.
  O canal de voz também tem um chat próprio (o botão de balão no topo mostra/esconde).
- **Volume por pessoa**: clique em alguém no canal de voz (no painel ou no palco). Cada tela compartilhada tem
  a própria barra de volume quando você passa o mouse. Os volumes ficam salvos no navegador.
- Para ter o áudio do jogo/filme, escolha *Tela inteira* e marque *Compartilhar áudio do sistema* (Chrome/Edge no Windows).
- Em cada tela: volume, destacar, tela cheia (ou clique duplo).
- **Perfil**: clique no seu nome (canto de baixo) ou na engrenagem. No cartão dá pra trocar foto, apelido e cor, ou sair da conta.

## Assistir vídeo junto (telão)
No chat: **/v nome do vídeo** (ou link) — o vídeo aparece grande no palco da call, sincronizado pra todo mundo.
No painel de música, o botão de **monitor** liga/desliga o telão pra o que estiver tocando. Usa a mesma fila da música.

## Efeitos de voz
No card de perfil (clique no seu avatar), em **Efeito de voz**: Normal, Esquilo, Monstro e Rádio.
O efeito é aplicado no seu PC antes de a voz ir pra call, então todo mundo ouve. **Testar** toca a sua própria
voz no fone por 30 s. O tom (Esquilo/Monstro) é feito pelo `efeitos-voz.js` (AudioWorklet).

## Música na call
No canal de voz aparece o painel **Música na call**: cole um link do YouTube e ele entra na fila.
Todo mundo da call pode tocar, pausar, pular, arrastar a barra e tirar da fila. Ninguém transmite o som:
cada pessoa toca o vídeo no próprio player do YouTube e o Orbyt mantém todos no mesmo ponto.
O volume da música é só seu (e ensurdecer cala a música também).

**Buscar pelo nome:** no chat, `/m nome da música` mostra 5 opções (só pra você); digite 1 a 5 e Enter
ou clique. Pra isso funcionar, crie uma chave da
**YouTube Data API v3** no Google Cloud e coloque na Vercel em *Settings > Environment Variables* com o nome
`YOUTUBE_API_KEY` (depois faça um Redeploy). A cota grátis dá ~100 buscas novas por dia; links colados não gastam cota.

## App para Windows (.exe)
O app desktop fica na pasta `desktop/` (Electron). Ele abre o site publicado na Vercel, então
**todo push na main já chega no app**, sem gerar outro instalador. O que ele tem a mais que o navegador:
seletor de tela próprio (com miniaturas e "Compartilhar o som do PC"), ícone na bandeja,
atalhos globais (**Ctrl+Shift+M** microfone, **Ctrl+Shift+D** ensurdecer) e fechar no X deixa rodando.

Pra gerar o instalador (precisa do Node.js):
```
cd desktop
npm install
npm run dist
```
O instalador sai em `desktop/dist/Orbyt Setup <versão>.exe`. Pra testar sem instalar: `npm start`.
Se trocar o domínio na Vercel, atualize o `APP_URL` no `desktop/main.js`. O logo fica em `assets/logo.svg`
(`npm run icones` regenera os ícones do app).

## Se alguém não conseguir ver a tela
Acontece com internet 4G ou com CGNAT. A solução é um servidor TURN:
adicione no `ICE_SERVERS` do `config.js` (há um exemplo comentado lá).

## Arquivos
| Arquivo | O que é |
|---|---|
| `index.html` | Estrutura das telas (login, comunidades, canais) |
| `style.css` | Visual |
| `app.js` | Toda a lógica (login, comunidades, canais, chat, WebRTC) |
| `icones.js` | Ícones em SVG |
| `config.js` | Seus dados do Supabase e qualidades de vídeo |
| `supabase.sql` | Tabelas, funções e regras de segurança do banco |
| `atualizacao-v3.sql` | Comunidades com canais de texto e de voz |
| `atualizacao-v4.sql` | Foto de perfil (coluna + pasta no Storage) |
| `atualizacao-v5.sql` | Foto da comunidade |
| `atualizacao-v6.sql` | Imagens no chat (até 35 MB) |
| `atualizacao-v7.sql` | Apagar mensagens (a sua, ou qualquer uma se for o dono) |
| `atualizacao-v8.sql` | Responder citando, editar a própria mensagem e reações com emoji |
| `atualizacao-v9.sql` | Tranca as comunidades: apaga regras de acesso estranhas e deixa só membro ver |
| `atualizacao-v10.sql` | Mensagens diretas (DM) entre quem está numa mesma comunidade |
| `atualizacao-v11.sql` | Fixar mensagens (dono da comunidade, ou qualquer um numa DM) |
| `atualizacao-v12.sql` | Soundboard: sons enviados pela comunidade (até 40, 1 MB cada) |
| `atualizacao-v13.sql` | Cargos e permissões (canais, apagar e fixar mensagens, expulsar, sons) |
| `api/previa.js` | Função da Vercel que monta a prévia dos links do chat |
| `api/buscar.js` | Função da Vercel que busca músicas no YouTube (`/m`) |
| `assets/logo.svg` | Logo do Orbyt |
| `vendor/ruido/` | Supressão de ruído por IA (RNNoise em WebAssembly, licença MIT) |
| `desktop/` | App para Windows (Electron) |

## Chat: responder, reagir, editar e @menção

Passe o mouse numa mensagem pra ver as ações:
- **Reagir** com 👍 ❤️ 😂 😮 😢 🔥 🎉 👀 (clique na reação de novo pra tirar; passe o mouse pra ver quem reagiu).
- **Responder**: a mensagem nova aparece com a citação em cima; clicar na citação leva até a original.
- **Editar** (só as suas): Enter salva, Esc cancela. Com o campo vazio, **↑** edita a sua última mensagem. Aparece "(editada)".
- **@menção**: digite `@` e escolha alguém da comunidade (ou `@todos`). Quem foi mencionado vê a mensagem destacada, um contador vermelho no canal e recebe notificação mesmo com o Orbyt aberto.

## Mensagens não lidas e notificações
Canal com mensagem nova fica em **negrito** e a comunidade ganha um **contador vermelho** na barra lateral.
Com o Orbyt em segundo plano chega **notificação do Windows** (e o ícone pisca na barra de tarefas no app).
Dá pra desligar a notificação e o som no card de perfil. O que já foi lido fica guardado em cada PC.

## Lançar uma versão nova do app desktop (atualização automática, 1.1+)
1. Suba a versão em `desktop/package.json` e rode `npm run dist` dentro de `desktop/`.
2. No GitHub (repositório Orbyt): **Releases → Draft a new release**, tag `vX.Y.Z`.
3. Anexe os **três** arquivos de `desktop/dist`: `Orbyt-Setup.exe`, `Orbyt-Setup.exe.blockmap` e `latest.yml`.
4. Publique como release normal (não pre-release).
Quem já tem o 1.1+ recebe sozinho: o app baixa em segundo plano e mostra "Reiniciar e atualizar".
