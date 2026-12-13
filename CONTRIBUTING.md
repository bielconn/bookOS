# Contribuindo com o BookOS

Obrigado pelo interesse em contribuir.

Este documento descreve o fluxo básico para propor melhorias ao BookOS. O projeto é um aplicativo desktop para Windows, desenvolvido com Electron, HTML, CSS e JavaScript.

## Antes de começar

1. Consulte as [issues existentes](https://github.com/bielconn/bookOS/issues) para evitar trabalho duplicado.
2. Para mudanças maiores, abra uma issue descrevendo o problema e a solução proposta antes de implementar.
3. Não inclua livros protegidos por direitos autorais, dados pessoais, credenciais, tokens ou arquivos de configuração locais em commits ou issues.

## Preparar o ambiente

Requisitos conhecidos do projeto:

- Windows.
- Node.js 22.
- npm.

Na raiz do repositório:

```bash
npm install
npm start
```

## Gerar uma versão de teste

Para gerar o instalador:

```bash
npm run build
```

Os arquivos gerados ficam em `dist/`. Não envie instaladores, arquivos temporários ou a pasta `node_modules/` como parte de uma contribuição de código.

## Enviar uma contribuição

1. Crie uma branch para sua alteração.
2. Faça mudanças pequenas e com objetivo claro.
3. Teste manualmente o fluxo afetado no aplicativo.
4. Descreva no pull request o problema, a solução e os testes realizados.
5. Inclua capturas de tela ou gravações curtas quando a mudança alterar a interface.

## Relatar problemas

Ao abrir uma issue, informe:

- O que você tentou fazer.
- O que esperava que acontecesse.
- O que aconteceu de fato.
- Passos para reproduzir o problema.
- Versão do BookOS e versão do Windows.
- Capturas de tela ou mensagens de erro, removendo antes qualquer dado pessoal.

## Escopo e licença

O BookOS ainda não possui um arquivo de licença no repositório. Até que o mantenedor publique os termos de contribuição e a licença aplicável, abrir uma issue ou enviar uma proposta não concede direitos de reutilização do código. Para alterações substanciais, converse com o mantenedor antes de investir tempo na implementação.
