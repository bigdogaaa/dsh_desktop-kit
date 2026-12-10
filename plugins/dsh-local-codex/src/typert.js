// Host metadata for the Codex catalog service.
import remote from './remote.js'

export const TYPERT = {
  package: 'dsh-local-codex',
  face: 'host',
  schemas: [
  ],
  get invocations() { return remote.descriptors },
  model: {
    "services": [
      {
        "description": "Read-only catalog for the bundle's model picker.",
        "summary": "Read-only catalog for the bundle's model picker.",
        "tags": [],
        "jsDoc": "/** Read-only catalog for the bundle's model picker. */",
        "key": "codexCatalog",
        "exportName": "CodexCatalog",
        "members": [
          {
            "kind": "method",
            "name": "list",
            "signature": "@Remote async list(signal: AbortSignal): Promise<CodexCatalogSnapshot>"
          }
        ],
        "types": [
          {
            "name": "CodexCatalogModel",
            "declaration": "export interface CodexCatalogModel {\n    model: string;\n    displayName: string;\n    hidden: boolean;\n    efforts: string[];\n}"
          },
          {
            "name": "CodexCatalogSnapshot",
            "declaration": "export interface CodexCatalogSnapshot {\n    executable: string;\n    userAgent: string;\n    models: CodexCatalogModel[];\n}"
          }
        ]
      }
    ],
    "events": [],
    "objects": []
  },
}
