# Contributing to DailyOS

## Development setup

Use Python 3.12 or later and Node 20.19+ (20.x) or 22.12+. From the repository root, set up the backend and run its tests in a virtual environment.

```sh
cd backend
python -m venv .venv
source .venv/bin/activate
python -m pip install -e '.[dev]'
python -m pytest
```

On PowerShell, activate with `.\.venv\Scripts\Activate.ps1`. In another terminal, run the frontend checks from the repository root.

```sh
cd frontend
npm ci
npm run lint
npm test
npm run build
```

Use the Compose stack for integrated testing and the demo seed for sample workspace data. [Self-hosting and demo setup](docs/self-hosting.md)

## Pull requests

- Describe the behavior change and how you tested it. Link a related issue when available.
- Keep changes focused. Add regression coverage when behavior changes and include screenshots for visible changes using demo data.
- For MCP changes, run the registry and authorization tests. Update the public tool list when a tool contract changes. [MCP setup](docs/mcp-setup.md)
- For suspected security issues, follow the private disclosure process. [Security policy](SECURITY.md)

DailyOS is licensed under GNU AGPL-3.0. By submitting a contribution, you agree to license it under the project's license. Include only code and assets that you have the right to contribute. [License](LICENSE)
