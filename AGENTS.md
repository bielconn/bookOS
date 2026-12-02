# BookOS Desktop

O BookOS é um app Electron para Windows. O processo principal fica em `electron/`, o leitor de PDF e EPUB em `frontend/` e os arquivos de instalação em `build/`.

- Use `npm install` e `npm start` para desenvolver. Use `npm run build` para gerar o instalador Windows.
- Preserve as dependências do leitor empacotadas localmente e mantenha scripts de EPUB desativados. Restrinja operações nativas a arquivos e pastas autorizados.
- Preserve o progresso, as notas, as marcações e as preferências salvas. Remover um item da biblioteca não deve apagar o arquivo original.
- Ao salvar anotações em PDF, preserve as anotações externas e evite duplicações. Em caso de falha na gravação, mantenha o arquivo original.
- Valide os fluxos de PDF e EPUB afetados e a compilação Windows. Informe quais testes foram executados.
