# Agenda Dev — Fase 1 (versão local)

Agenda de melhorias/tarefas por projeto, com assistente de IA via Groq. Tudo salvo no `localStorage` — sem backend, sem login.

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
- `app.js` — toda a lógica (estado, CRUD, render, chat/Groq)
- `manifest.json` — metadados do PWA
- `sw.js` — service worker (cache offline do CRUD; chat exige internet)
- `icon-192.png` / `icon-512.png` — ícones do app

## Usando o assistente de IA

1. Toque no ícone de chat (balão, ao lado do botão "+").
2. Cole sua chave da API da Groq (gratuita em [console.groq.com](https://console.groq.com) → API Keys).
3. O app consulta automaticamente quais modelos estão ativos na sua conta e popula o seletor — não depende de uma lista fixa que pode ficar obsoleta.
4. Converse naturalmente, por exemplo:
   - "adiciona uma melhoria urgente no BuscaFig pra corrigir o filtro de busca"
   - "lista as pendentes do HigiLar Site"
   - "marca a melhoria do SEO como concluída"
   - "muda a prioridade da paginação pra alta"

A chave fica salva só no seu navegador (`localStorage`) e é usada apenas para chamar a API da Groq diretamente do seu dispositivo.

## O que esperar nesta fase

- Sem login, sem sincronização entre dispositivos — cada navegador tem seus próprios dados.
- Histórico do chat não persiste entre sessões (reinicia ao recarregar a página).
- CRUD funciona offline; o chat precisa de internet.

## Próxima fase (combinada, ainda não implementada)

Login com Firebase Auth + Firestore por usuário, sincronização em tempo real entre dispositivos, e migração automática do que estiver no `localStorage` no primeiro login.
