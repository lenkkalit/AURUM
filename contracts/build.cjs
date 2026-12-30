const fs = require('node:fs');
const solc = require('solc');
const path = require('node:path');
process.chdir(__dirname);
const input = {
  language: 'Solidity',
  sources: { 'Aurum.sol': { content: fs.readFileSync('Aurum.sol', 'utf8') } },
  settings: {
    optimizer: { enabled: true, runs: 200 },
    evmVersion: 'prague',
    outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } },
  },
};
const output = JSON.parse(
  solc.compile(JSON.stringify(input), {
    import: (name) => ({ contents: fs.readFileSync(require.resolve(name), 'utf8') }),
  }),
);
for (const e of output.errors || []) {
  console.error(e.formattedMessage);
  if (e.severity === 'error') process.exit(1);
}
const build = { compiler: solc.version() };
for (const [name, contract] of Object.entries(output.contracts['Aurum.sol'])) {
  build[name] = { abi: contract.abi, bytecode: '0x' + contract.evm.bytecode.object };
}
fs.writeFileSync(path.resolve('artifacts.json'), JSON.stringify(build));
