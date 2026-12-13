# Padrão TISS — arquivos oficiais da ANS

`xsd/4.03.00/`: esquemas XML (XSD) do Componente de Comunicação do Padrão
TISS, versão 4.03.00, baixados do site da ANS (pacote
`PadroTISSComunicao_202511.zip`, publicação de novembro de 2026). Não
editar: servem para validar, nos testes, o XML dos lotes que o PEP gera
(`src/utils/tiss/loteTiss.test.js` e o teste "lote TISS" do e2e).

Quando a ANS publicar outra versão, baixe o novo componente em
gov.br/ans → Padrão TISS, coloque os XSD numa pasta da versão nova e ajuste
`VERSAO_TISS` e a estrutura em `src/utils/tiss/loteTiss.js`.
