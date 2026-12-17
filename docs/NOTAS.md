# Notas: arquivos .md e mapa de assuntos

No desktop, **Notas**, na barra lateral, abre na área principal do Rastro e lê e grava arquivos `.md` em uma pasta escolhida por você. Pode ser uma pasta vazia ou um vault do Obsidian. Os arquivos são a fonte primária: o SQLite guarda só o caminho da pasta (tabela `vault`, migração 008).

O diário e as notas são separados por decisão de produto: o diário, as tarefas e a sincronização ficam no SQLite e não usam essa pasta. Notas com nome `AAAA-MM-DD.md` que já estiverem na pasta aparecem como dias no percurso do mapa.

## Ideia

Tudo o que você escreve vira um arquivo `.md`, inclusive os dias do diário. O mapa mostra esses arquivos como um terreno:

| No mapa | Significado |
| --- | --- |
| Distância entre notas | Semelhança do texto e ligações entre elas |
| Altura do relevo | Quantidade de notas sobre o assunto |
| Nome em itálico | Assunto, vindo da primeira `#etiqueta` da nota |
| Linha escura | Ligação escrita, `[[nota]]` |
| Linha azul tracejada | Assunto parecido, ainda sem ligação |
| Traçado magenta | Percurso dos dias: triângulo no início, círculo duplo no mais recente |

A linguagem visual vem das cartas de orientação, o esporte em que se percorre um terreno com mapa. As fontes continuam as do Rastro (Literata e Atkinson Hyperlegible Next).

## O que dá para fazer

- **Árvore:** criar, renomear, mover (arrastando ou pelo menu), excluir com desfazer, importar arquivos `.md`. Renomear ou mover atualiza os `[[links]]`.
- **Notas:** modos Ler e Escrever, autocompletar em `[[`, continuação de listas, tarefas, tabelas, código, citações, etiquetas e propriedades do Obsidian (ocultas na leitura).
- **Mapa:** abrir notas, arrastar uma até outra para ligá-las, filtrar camadas e voltar no tempo com **Refazer percurso**.
- **Conexões:** quem cita a nota, quem a menciona sem ligar e quem fala de algo parecido, com as palavras em comum e o botão **Ligar**.
- **Busca (⌘K):** encontra ou cria notas e acende os resultados no mapa.
- **Pendências:** reúne os `- [ ]` de todo o acervo.

## Gravação

- O Rust ([`vault.rs`](../src-tauri/src/vault.rs)) escolhe a pasta pelo seletor do sistema e aceita da interface só caminhos relativos, sem itens ocultos nem atalhos.
- A interface muda na hora, e uma fila ([`acervo-aberto.js`](../notas/acervo-aberto.js)) repete as mudanças no disco, em ordem. O texto é gravado meio segundo após a digitação, ao trocar de seção, ao sair da janela e ao fechar.
- Cada gravação confere se o arquivo ainda é o que o Rastro leu. Se outro editor o mudou, a versão da pasta fica no lugar e a sua é salva como `Nome (cópia do Rastro).md`.
- Ao voltar para Notas ou reativar a janela, o Rastro lê de novo a pasta.
- Itens excluídos vão para `.trash`, dentro da própria pasta. Pastas são movidas e excluídas inteiras, com imagens e outros arquivos. O Rastro não esvazia `.trash`.
- Arquivos que não são UTF-8 ficam fora do mapa e não são alterados.

## Limites

- A semelhança é TF-IDF, calculada no dispositivo. Ela aproxima textos com as mesmas palavras, não com o mesmo sentido. Nada é enviado à OpenAI.
- A pasta não passa pela sincronização do Rastro. Imagens são preservadas, mas não aparecem na nota.
- No Linux, editar uma nota renova a data de criação do arquivo, usada na linha do tempo. Dias do diário usam a data do nome.
- O mapa compara todas as notas entre si. Acima de cerca de mil notas, o cálculo precisa sair da linha principal.
- A versão web publicada e a POC não têm Notas.

## Desenvolvimento

`npm run dev:pwa` e `http://127.0.0.1:1430/?notas` abrem a interface no navegador com notas fictícias ([`exemplo.js`](../notas/exemplo.js)). `npm run test:web` cobre a fila de gravação.

Para rodar o desktop sem tocar no seu diário, use outro identificador. A migração 008 impede versões anteriores do Rastro de abrir o banco:

```bash
npx tauri dev --config '{"identifier":"com.rafhael.rastro.teste"}'
```

## Próximos passos

1. **Embeddings.** Trocar `vectorize` em [`vetores.js`](../notas/vetores.js) por vetores guardados localmente, como na fase 5b do [plano do assistente](PLANO-ASSISTENTE.md). Indexar com a OpenAI envia o texto de todas as notas e precisa partir de uma ação explícita. Um modelo local evita esse envio.
2. **Sincronização** da pasta entre dispositivos.
