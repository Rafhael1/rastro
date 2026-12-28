# Bico em Rive

Fonte da cena que o Rastro mostra na tela Hoje. O app carrega a cópia exportada, `bico.riv`, na raiz do repositório; nada desta pasta vai para os builds.

- `scene.rml`: o Bico inteiro (desenho, humores, transições). O contrato com quem usa está no topo do arquivo.
- `pagina/`: Bico grande e comparação lado a lado com `mascot-art.js`.

## Ver

- `rive .` nesta pasta abre a prévia do Rive.
- `npm install && npm start` em `pagina/` abre a comparação em http://127.0.0.1:8790. Ela lê `build/bico-rive.riv`.
- `rive . --publish=local` regrava esse arquivo depois de mudar a cena. Não põe nada no ar, mas conta na cota mensal da conta Rive. Para levar a mudança ao app, copie-o para `bico.riv` na raiz.

## Custos aceitos

- No plano atual da conta, o arquivo sai com a tela de abertura do Rive: cada Bico começa com um quadro preto de 2 a 3 s. No app, o SVG do Bico cobre essa vinheta: `mascot-stage.js` só mostra o canvas depois que o canto fica transparente e o personagem aparece por 300 ms seguidos. Um plano pago exporta sem a vinheta e torna o contorno desnecessário.
- O motor soma cerca de 500 KB compactados; o SVG tem 2 KB.
- O motor exige `'wasm-unsafe-eval'` na política de segurança do app (`/?csp=app` mostra o bloqueio sem isso).
