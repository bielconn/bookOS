# BookOS

**BookOS é um aplicativo desktop para Windows que reúne sua biblioteca de livros digitais, leitura de PDF e EPUB e ferramentas para organizar suas anotações.**

[Baixar a versão mais recente](https://github.com/bielconn/bookOS/releases/latest) · [Reportar um problema](https://github.com/bielconn/bookOS/issues) · [Ver versões](https://github.com/bielconn/bookOS/releases)

## Visão geral

O BookOS foi desenvolvido para tornar a leitura digital mais organizada: os livros ficam reunidos em uma biblioteca visual e as ferramentas de leitura e consulta ficam no mesmo aplicativo.

### Biblioteca visual

Explore seus livros por capas e retome a leitura.

![Captura da estante 3D do BookOS com livros na biblioteca](docs/images/biblioteca-3d.jpg)

### Leitor e Caderno

O foco de leitura destaca em vermelho a linha sob o cursor para ajudar a acompanhar o texto. O Caderno reúne anotações, resumos e páginas salvas para consulta durante a leitura.

![Demonstração do foco de leitura no PDF com o Caderno aberto na lateral](docs/images/foco-de-leitura.gif)

*Demonstração com um livro de exemplo.*

### Recursos documentados

- Biblioteca visual em 3D.
- Leitura de arquivos PDF e EPUB.
- Ferramenta de foco de leitura por linha.
- Caderno para consultar anotações, resumos e páginas salvas.
- Escolha da pasta de livros ou adição de livros à biblioteca.
- Instalador para Windows.

## Instalação

1. Abra a página de [Releases](https://github.com/bielconn/bookOS/releases).
2. Entre na versão mais recente publicada.
3. Em **Assets**, baixe o instalador do BookOS para Windows.
4. Execute o instalador e abra o aplicativo.
5. Na primeira utilização, use **Adicionar livros** ou **Vincular pasta de livros** para escolher sua coleção.

> Use uma versão marcada como publicada. Versões em rascunho não são releases destinadas à instalação pública.

## Desenvolvimento

### Requisitos

- Windows (o fluxo de build automatizado deste repositório utiliza Windows).
- Node.js 22.
- npm.

### Executar localmente

Clone o repositório e instale as dependências:

```bash
git clone https://github.com/bielconn/bookOS.git
cd bookOS
npm install
npm start
```

### Gerar o instalador

```bash
npm run build
```

O script de build configura os recursos do aplicativo e executa o Electron Builder. Os artefatos são gerados na pasta `dist/`.

## Como contribuir

Sugestões, relatos de bugs e propostas de melhoria são bem-vindos. Antes de começar uma alteração, consulte [CONTRIBUTING.md](CONTRIBUTING.md) e verifique se já existe uma issue relacionada.

- [Abrir uma issue](https://github.com/bielconn/bookOS/issues)
- [Consultar pull requests](https://github.com/bielconn/bookOS/pulls)

## Licença e uso do código

**Este repositório ainda não contém um arquivo de licença.** A publicação do código no GitHub permite sua visualização, mas não concede automaticamente permissão para reutilizar, modificar ou distribuir o software. Consulte o mantenedor antes de incorporar o código a outro projeto.
