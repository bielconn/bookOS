# BookOS

Leitor de PDF e EPUB para Windows, com biblioteca 3D, foco de linha e um caderno para guardar marcações, anotações e resumos.

[Baixar o instalador em Releases](https://github.com/bielconn/bookOS/releases/latest)

## Por dentro do BookOS

### Biblioteca 3D

Navegue pelas capas e retome a leitura de onde parou.

![Captura da estante 3D do BookOS com livros na biblioteca](docs/images/biblioteca-3d.jpg)

### Leitura e Meu caderno

**Leia sem perder a linha.** A linha sob o cursor fica vermelha para guiar seu olhar. Se você desviar a atenção, fica mais fácil encontrar onde parou e retomar a leitura no seu ritmo.

Use o Caderno para consultar anotações, resumos e páginas salvas sem sair do livro.

![O cursor passa pelas linhas do PDF e a linha sob o cursor fica vermelha, com o Caderno aberto na lateral](docs/images/foco-de-leitura.gif)

*Demonstração animada do foco de leitura com um livro de exemplo.*

**O que a pesquisa mostrou.** Algumas réguas digitais ajudaram leitores com dislexia a ler mais rápido. Em um estudo com destaque sob o cursor, mais parecido com o BookOS, a velocidade foi semelhante à do texto sem destaque. [Niklaus et al. (2023)](https://doi.org/10.1145/3544548.3581367) · [Vatány et al. (2026)](https://doi.org/10.34314/8j37se94)

## Comece a ler

1. Em **Assets** na página da Release, baixe e abra o arquivo **BookOS-Setup**.
2. Na biblioteca, use **Adicionar livros** ou **Vincular pasta de livros** para montar sua coleção.

## Sugestões e contribuições

Abra uma [issue](https://github.com/bielconn/bookOS/issues) para relatar um erro ou sugerir uma melhoria. Se tiver uma alteração pronta, envie um [pull request](https://github.com/bielconn/bookOS/pulls).

## Desenvolvimento

Na raiz do projeto, rode `npm install` e `npm start`. O BookOS usa Electron e inclui as bibliotecas de leitura para funcionar offline. Use `npm run build` para gerar o instalador Windows em `dist/`.
