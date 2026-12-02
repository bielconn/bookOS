# BookOS

Leitor de PDF e EPUB para Windows, com biblioteca 3D, foco de linha e um caderno para guardar marcações, anotações e resumos.

[Baixar o instalador em Releases](https://github.com/bielconn/bookOS/releases/latest)

## Por dentro do BookOS

### Biblioteca 3D

Navegue pelas capas e retome a leitura de onde parou.

![Captura da estante 3D do BookOS com livros na biblioteca](docs/images/biblioteca-3d.jpg)

### Leitura e Meu caderno

A linha em vermelho acompanha o texto sob o cursor. Use o Caderno para consultar anotações, resumos e páginas salvas sem sair do livro.

![Leitor PDF do BookOS com uma linha em vermelho e o Caderno aberto na lateral](docs/images/leitor-e-caderno.jpg)

*Captura do leitor com um livro de demonstração.*

## Comece a ler

1. Em **Assets** na página da Release, baixe e abra o arquivo **BookOS-Setup**.
2. Na biblioteca, use **Adicionar livros** ou **Vincular pasta de livros** para montar sua coleção.

## Sugestões e contribuições

Abra uma [issue](https://github.com/bielconn/bookOS/issues) para relatar um erro ou sugerir uma melhoria. Se tiver uma alteração pronta, envie um [pull request](https://github.com/bielconn/bookOS/pulls).

## Desenvolvimento

Na raiz do projeto, rode `npm install` e `npm start`. O BookOS usa Electron e inclui as bibliotecas de leitura para funcionar offline. Use `npm run build` para gerar o instalador Windows em `dist/`.
