import json
import os
from pathlib import Path
from urllib.parse import quote

tag = os.environ["RELEASE_TAG"]
repo = os.environ["GITHUB_REPOSITORY"]
directory = Path("instaladores")
platforms = {}
for target, suffix in {
    "linux-x86_64": ".deb",
    "darwin-aarch64": ".app.tar.gz",
    "windows-x86_64": ".exe",
}.items():
    artifact, = directory.glob(f"*{suffix}")
    signature = (directory / (artifact.name + ".sig")).read_text().strip()
    if not signature or not artifact.stat().st_size:
        raise SystemExit(f"Pacote ou assinatura vazia para {target}")
    platforms[target] = {
        "signature": signature,
        "url": f"https://github.com/{repo}/releases/download/{tag}/{quote(artifact.name)}",
    }

manifest = {"version": tag.removeprefix("v"), "platforms": platforms}
(directory / "latest.json").write_text(json.dumps(manifest, indent=2))
