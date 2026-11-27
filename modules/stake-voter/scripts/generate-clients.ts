import { rootNodeFromAnchor } from "@codama/nodes-from-anchor";
import {
  bottomUpTransformerVisitor,
  createFromRoot,
  numberValueNode,
  updateDefinedTypesVisitor,
} from "codama";
import {
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { renderVisitor } from "@codama/renderers-js";

import { fileURLToPath } from "url";
import path from "path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// The plugin IDL comes from `anchor build`. The governance IDL is the upstream
// governance-sdk file, vendored in ../idls with three local changes: two
// instructions removed, one GovernanceConfig field renamed `reserved`, and the
// error only that field raises removed.
const targets = [
  {
    name: "stake-voter",
    idl: path.join(__dirname, "../../../idls/effect_stake_voter.json"),
    isNativeProgram: false,
  },
  {
    name: "governance",
    idl: path.join(__dirname, "../idls/spl_governance.json"),
    isNativeProgram: true,
  },
];

// SPL Governance is not an Anchor program. It reads optional accounts by
// position, so an absent one must be left out, not replaced by the program ID.
// Its published IDL also marks rent payers and the proposal deposit as read only.
const nativeProgramVisitor = bottomUpTransformerVisitor([
  {
    select: "[instructionNode]",
    transform: (node) => ({ ...node, optionalAccountStrategy: "omitted" }),
  },
  {
    select: "[instructionAccountNode]payer",
    transform: (node) => ({ ...node, isWritable: true }),
  },
  {
    select: "[instructionAccountNode]proposalDepositAccount",
    transform: (node) => ({ ...node, isWritable: true }),
  },
  // The program uses this field to keep a vote open after voting time. The DAO
  // closes every vote when voting time ends, so the client always writes 0 and
  // nobody passes it in.
  {
    select: "[definedTypeNode]governanceConfig.[structFieldTypeNode]reserved",
    transform: (node) => ({
      ...node,
      defaultValue: numberValueNode(0),
      defaultValueStrategy: "omitted",
    }),
  },
]);

// The IDL has a type RealmConfig and a type RealmConfigArgs. Codama names the
// input type of the first "RealmConfigArgs" as well, so the second is renamed.
const nativeTypeNamesVisitor = updateDefinedTypesVisitor({
  realmConfigArgs: { name: "realmConfigParams" },
  governingTokenConfigArgs: { name: "governingTokenConfigParams" },
});

// Codama imports sibling types with `from '.'`. Node ESM needs the file name,
// and the shared fix-generated-imports script only rewrites paths that start
// with ./ or ../
const fixBareDirectoryImports = (directory: string) => {
  for (const entry of readdirSync(directory)) {
    const entryPath = path.join(directory, entry);
    if (statSync(entryPath).isDirectory()) {
      fixBareDirectoryImports(entryPath);
    } else if (entryPath.endsWith(".ts")) {
      const original = readFileSync(entryPath, "utf-8");
      const updated = original.replace(/from '\.';/g, "from './index.js';");
      if (updated !== original) writeFileSync(entryPath, updated);
    }
  }
};

const generateClient = async (
  name: string,
  idlPath: string,
  isNativeProgram: boolean,
) => {
  const idl = JSON.parse(readFileSync(idlPath, "utf-8"));

  const codama = createFromRoot(rootNodeFromAnchor(idl));
  if (isNativeProgram) {
    codama.update(nativeProgramVisitor);
    codama.update(nativeTypeNamesVisitor);
  }
  const pathToGeneratedFolder = path.join(
    __dirname,
    "../clients/js/@generated",
    name,
  );
  const options = {};
  await codama.accept(renderVisitor(pathToGeneratedFolder, options));
  fixBareDirectoryImports(pathToGeneratedFolder);
};

for (const target of targets) {
  const { name, idl, isNativeProgram } = target;
  console.log(`Generating client for ${name}...`);
  await generateClient(name, idl, isNativeProgram);
}
