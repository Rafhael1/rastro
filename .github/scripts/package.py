import json
import os
import subprocess
import sys
from pathlib import Path

bundle = sys.argv[1]
public_key = os.environ["TAURI_SIGNING_PUBLIC_KEY"].strip()
if not public_key or not os.environ["TAURI_SIGNING_PRIVATE_KEY"]:
    raise SystemExit("Configure as chaves de assinatura do atualizador no GitHub.")

config = {
    "plugins": {"updater": {"pubkey": public_key}},
    "bundle": {"createUpdaterArtifacts": True},
}
subprocess.run([
    "node", "node_modules/@tauri-apps/cli/tauri.js", "build",
    "--config", json.dumps(config), "--bundles", "app,dmg" if bundle == "dmg" else bundle, "--", "--locked",
], check=True)

root = Path("src-tauri/target/release/bundle")
output = Path("instaladores")
output.mkdir()
patterns = {
    "deb": ["deb/*.deb"],
    "dmg": ["dmg/*.dmg", "macos/*.app.tar.gz"],
    "nsis": ["nsis/*.exe"],
}
for pattern in patterns[bundle]:
    artifact, = root.glob(pattern)
    artifact.rename(output / artifact.name)
    if artifact.suffix != ".dmg":
        signature = artifact.with_name(artifact.name + ".sig")
        signature.rename(output / signature.name)
