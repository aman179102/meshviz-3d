# Security Policy

## Supported Versions

| Version | Supported          |
| ------- | ------------------ |
| 0.1.x   | :white_check_mark: |

## Reporting a Vulnerability

If you discover a security vulnerability in **MeshViz 3D**, please report it responsibly:

1. **Do not** open a public GitHub issue for security vulnerabilities.
2. Email or contact the maintainer (**Aman Kumar**, `@aman179102`) via [https://aman179102.netlify.app/](https://aman179102.netlify.app/) with:
   - A clear description of the vulnerability and potential impact.
   - Steps to reproduce or a minimal proof of concept.
   - Affected files, components, or versions.
3. You can expect an acknowledgment within 48 hours and regular status updates until a fix is released.

## Security Design & Threat Model

MeshViz 3D runs entirely client-side in the browser with no backend API or persistent server-side storage:

- **Custom JSON Topology Import (`parseTopologyJson`)**: Strictly validates parsed JSON payloads for required fields, node/edge schemas, and referential integrity (`source`/`target` node IDs) before rendering, rejecting malformed or dangling structures.
- **DOM & Rendering**: Topology labels and inspector fields are rendered safely without executing arbitrary HTML or script payloads from imported JSON.
- **Dependencies**: Built with TypeScript (`strict` mode), Three.js, GSAP, and Vite. Automated CI checks (`npm test` and `npm run build`) run on every push and pull request.
