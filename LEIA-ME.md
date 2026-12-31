# Bot do UNMAPPED no Discord

Boas-vindas e cargos, moderação, tickets e ajuda no fórum de sugestões. Fica ligado 24 horas no bot-hosting.net, ou neste PC enquanto a janela estiver aberta. **Use um lugar de cada vez:** ligado nos dois, ele responde tudo em dobro.

## Criar o bot no Discord

1. Abra <https://discord.com/developers/applications>, clique em **New Application** e dê o nome do bot.
2. No menu **Bot**, ligue **Server Members Intent** e **Message Content Intent** e salve. Sem isso o bot não vê quem entra nem o texto das mensagens.
3. Ainda em **Bot**, clique em **Reset Token** e copie o token. Ele é a senha do bot: não mostre a ninguém nem cole em conversas.
4. Ligue o bot de um dos dois jeitos abaixo. Na primeira vez ele mostra um endereço: abra, escolha o servidor e autorize.
5. No Discord, em **Configurações do servidor > Cargos**, arraste o cargo do bot para cima dos cargos que ele vai entregar e das pessoas que ele pode punir.

## Ligar no bot-hosting.net

1. Crie a conta em <https://bot-hosting.net> e clique em **New deployment**.
2. Escolha **Application**, depois **GitHub**. Clique em **Connect GitHub**, autorize e escolha `unmapped-discord-bot`, branch `main`.
3. Deixe marcado **Pull automatically at every restart** e, em **Runtime**, **Node.js 24**.
4. Dê o nome `unmapped-bot` e clique em **Launch deployment**.
5. Na aba **Environment**, clique em **Add variable**: em Key escreva `DISCORD_TOKEN`, em Value cole o token, marque **Secret** e salve.
6. Na aba **Console**, espere aparecer o endereço do convite ou `Ligado em "..."`. Se faltar algo, o motivo aparece ali.

No plano grátis é preciso renovar à mão a cada 4 dias em **Billing**. No Starter, não.

## Atualização automática

A cada mudança neste repositório, o GitHub roda os testes e, se passarem, reinicia o bot, que puxa a versão nova. Se falharem, o GitHub não reinicia o bot. Para ligar, uma vez só:

1. No bot-hosting.net, em **Settings > Developer > API keys**, crie uma chave marcando só `deployments:read` e `deployments:power`. Copie: ela aparece uma vez.
2. Neste repositório, em **Settings > Secrets and variables > Actions**, clique em **New repository secret**: em Name escreva `BOT_HOSTING_KEY`, em Secret cole a chave.

O andamento aparece na aba **Actions** daqui.

## Ligar neste PC

1. Nesta pasta, copie `.env.example` com o nome `.env`, abra no Bloco de Notas e cole o token depois de `DISCORD_TOKEN=`.
2. Abra `ligar.cmd` com dois cliques e deixe a janela aberta.

## Configurar no Discord

O jeito rápido é um comando só, `/montar`, que só administradores usam:

1. Em **Configurações do servidor > Cargos > cargo do bot > Permissões**, ligue **Administrador** e salve. Sem isso o bot não entra nos canais com cadeado.
2. Digite `/montar`. Ele mostra os cargos, os canais e quem vai ver e escrever em cada um. Nada muda até você clicar em **Montar**.
3. Nas permissões do cargo do bot, desligue **Administrador** e ligue **Mencionar @everyone, @here e todos os cargos** (sem ela, a equipe não recebe o aviso de ticket novo). Depois dê o cargo **Equipe** a quem modera.

Ele aproveita os cargos e canais que já existem e não apaga nada. Usar de novo só faz o que falta. `/montar acao:Desfazer` devolve as permissões que os canais tinham antes. Os canais e quem entra em cada um estão no começo de `src/features/build.js`.

Depois do `/montar`, `/emojis` põe um emoji no nome de cada canal e categoria. Também mostra o antes e o depois, e `/emojis acao:Desfazer` traz os nomes antigos. Os nomes ficam em `textos.json`, em `nomes`: troque o emoji lá e use o comando de novo. O bot reconhece o canal pelas letras do nome, com ou sem emoji.

Para escolher à mão, faça nesta ordem. Só quem pode gerenciar o servidor vê estes comandos.

1. `/configurar canais`: escolha boas-vindas, regras, registro e pedidos de teste (dois canais só da equipe), o fórum de sugestões que já existe e a categoria dos tickets.
2. `/configurar cargos`: o cargo da equipe que atende os tickets e, se quiser, os cargos de quem aceita as regras, de apoiador e de testador.
3. `/configurar cargo-adicionar`: uma vez para cada cargo que as pessoas podem escolher.
4. `/painel`: publique as boas-vindas, as regras, os cargos e os tickets.
5. `/configurar ver`: mostra o que falta e o que está errado.

## Apoiadores e testadores

1. No canal de suporte, a pessoa clica em **Quero apoiar o projeto** e conversa com a equipe num canal privado.
2. Se a equipe aceitar, clica ali mesmo em **Tornar apoiador**.
3. Só apoiadores conseguem usar **Quero testar o jogo**, que abre um formulário com perguntas.
4. O pedido chega no canal `pedidos-de-teste`, só da equipe, com os botões **Aprovar** (dá o cargo Testador) e **Recusar** (com motivo, se quiser). A pessoa recebe a resposta no privado. Quem foi recusado pode pedir de novo depois de 14 dias.

As perguntas ficam em `textos.json`, em `testes`: até 5, do tipo `texto`, `longo` ou `lista`. O prazo fica em `config.json`.

## Falar pelo bot

Só para quem pode gerenciar o servidor. Ninguém vê quem usou, mas o canal de registro guarda o nome e o endereço da mensagem.

- `/say mensagem:` envia o texto. Para pular linha, escreva `\n`. Se quiser: `canal`, `arquivo`.
- `/say2` abre um formulário com título, texto em várias linhas, imagem ou vídeo, cor e rodapé. Se quiser: `canal`, e `marcar` para avisar um cargo.

## Comandos da equipe

| Comando | O que faz |
| --- | --- |
| `/avisar`, `/avisos`, `/remover-aviso` | Avisos que valem 30 dias: 3 silenciam por 1 hora, 5 por 1 dia |
| `/silenciar`, `/liberar` | Tira e devolve a fala por um tempo |
| `/expulsar`, `/banir`, `/desbanir` | Banir também funciona com o ID de quem já saiu |
| `/limpar` | Apaga até 100 mensagens do canal; as fixadas ficam |
| `/sugestao` | Dentro de uma sugestão: publica a resposta da equipe, troca etiqueta e pode encerrar |

Cada comando aparece para quem tem a permissão correspondente do Discord. Para liberar a outro cargo: **Configurações do servidor > Integrações > o bot**.

## Filtro automático

Apaga e avisa: convite para outro servidor, `@everyone` com link, mais de 5 marcações, 6 mensagens em 5 segundos e a mesma mensagem 3 vezes em 1 minuto, mesmo em canais diferentes. Quem entrou há menos de 24 horas só manda links dos sites permitidos; nesse caso a mensagem é apagada, sem aviso. O filtro nunca expulsa nem bane, e não age sobre a equipe nem dentro dos tickets.

## Mudar textos e limites

- `textos.json`: tudo o que aparece nos painéis e nas boas-vindas, inclusive as regras e as opções de "Quero apoiar o projeto".
- `config.json`: cor, limites do filtro, palavras proibidas, punições.

Mude aqui no GitHub: abra o arquivo, clique no lápis e salve em **Commit changes**; o bot se atualiza sozinho. Não mude pela aba **Files** da hospedagem, porque a próxima atualização desfaz. No PC, feche a janela do bot e abra `ligar.cmd` de novo. Painéis já publicados só mudam com `/painel` ou `/montar` de novo; no mesmo canal, o painel que já existe é trocado.

## O que fica guardado

`dados/bot.db` guarda canais e cargos escolhidos, avisos e a lista de tickets. O bot-hosting.net guarda cópias sozinho, na aba **Backups**. Para mudar o bot de lugar sem perder nada, leve esse arquivo junto. A conversa dos tickets fechados vai como texto para o canal de registro.

## Para quem for mexer no código

Node 22.13 ou mais novo. `npm test` roda tudo contra um Discord de mentira neste PC, sem token e sem internet.
