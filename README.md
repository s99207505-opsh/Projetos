# Lumen

Lumen é uma plataforma de inteligência artificial para conversar, pesquisar, criar artefatos e executar trabalho com ferramentas reais.

## O que funciona

- Conversa em streaming com modos Auto, Rápido, Especialista, Agente e Pesquisa
- Orquestração entre provedores configurados no servidor
- Pesquisa na web, leitura de páginas e navegador em nuvem
- Arquivos da conversa, execução de código e computador em nuvem quando a chave existe
- Documentos, apresentações, sites e imagens
- Projetos, memória, habilidades e agendas
- Dados por pessoa autenticada, em Postgres

## Desenvolvimento

```bash
npm install
npm run dev
```

As chaves ficam apenas em variáveis de ambiente do servidor. Sem elas, a interface abre e a conversa informa que falta um provedor.

## Publicação

O app declara Postgres em `cursor-app.json`. O build aplica `migrations/`.
