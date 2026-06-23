# Agenda Dev — Fase 1 (versão local)

App de gestão de **projetos**, cada um com suas próprias melhorias/tarefas. Tem um assistente de IA via Groq. Tudo salvo no `localStorage` — sem backend, sem login.

## Como funciona

- A tela inicial é a lista de **Projetos** (cards com nome, descrição, status e contagem de pendentes).
- Toque em um projeto para entrar e ver suas melhorias — lá tem busca, filtros por status/prioridade, e o botão "+" cria uma nova melhoria dentro daquele projeto.
- Use o botão "←" no topo para voltar à lista de projetos.
- Se você já tinha melhorias cadastradas de uma versão anterior do app (sem a entidade projeto), elas são **migradas automaticamente**: cada nome de projeto já usado ganha um card próprio na primeira vez que o app carrega.

## Como rodar

PWAs precisam ser servidos por http (não funcionam abrindo o `index.html` direto com `file://`, porque o service worker e o manifest exigem isso).

**Opção mais simples — Python:**
```bash
cd agenda-dev
python3 -m http.server 8080
```
Depois abra `http://localhost:8080` no navegador.

**Ou com Node:**
```bash
npx serve .
```

No celular: acesse o mesmo endereço pela rede local (ex: `http://SEU_IP:8080`) e use "Adicionar à tela inicial" para instalar como app.

## Estrutura de arquivos

- `index.html` — interface (HTML + CSS)
- `app.js` — toda a lógica (estado, CRUD de projetos e melhorias, render, chat/Groq)
- `manifest.json` — metadados do PWA
- `sw.js` — service worker (cache offline do CRUD; chat exige internet)
- `icon-192.png` / `icon-512.png` — ícones do app

## Usando o assistente de IA

1. Toque no ícone de chat (balão, ao lado do botão "+").
2. Cole sua chave da API da Groq (gratuita em [console.groq.com](https://console.groq.com) → API Keys).
3. O app consulta automaticamente quais modelos estão ativos na sua conta e popula o seletor — não depende de uma lista fixa que pode ficar obsoleta.
4. Converse naturalmente, por exemplo:
   - "adiciona uma melhoria urgente no BuscaFig pra corrigir o filtro de busca" (cria o projeto BuscaFig automaticamente se ele não existir)
   - "cria um projeto chamado PetShop App"
   - "lista as pendentes do HigiLar Site"
   - "marca a melhoria do SEO como concluída"
   - "muda a prioridade da paginação pra alta"

A chave fica salva só no seu navegador (`localStorage`) e é usada apenas para chamar a API da Groq diretamente do seu dispositivo.

## O que esperar nesta fase

- Sem login, sem sincronização entre dispositivos — cada navegador tem seus próprios dados.
- Histórico do chat não persiste entre sessões (reinicia ao recarregar a página).
- CRUD funciona offline; o chat precisa de internet.
- Excluir um projeto também exclui as melhorias cadastradas nele (o app avisa antes).

## Próxima fase (combinada, ainda não implementada)

Login com Firebase Auth + Firestore por usuário, sincronização em tempo real entre dispositivos, e migração automática do que estiver no `localStorage` no primeiro login.

