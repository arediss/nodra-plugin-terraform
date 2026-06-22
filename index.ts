import type { Host, ImportResult } from './nodra-plugin-sdk';
import { fromTfState } from './terraform';

/** A raw Terraform state file: JSON with `terraform_version` + `resources[]`. */
function isTfState(text: string): boolean {
  try {
    const v = JSON.parse(text) as Record<string, unknown>;
    return !!v && typeof v === 'object' && Array.isArray(v.resources) && 'terraform_version' in v;
  } catch {
    return false;
  }
}

const plural = (n: number) => (n > 1 ? 's' : '');

export function register(host: Host): void {
  host.importers.register({
    id: 'terraform',
    label: 'Terraform state (.tfstate)',
    extensions: ['tfstate'],
    detect: isTfState,
    parse: (text): ImportResult => {
      const r = fromTfState(JSON.parse(text), (q, p) => host.blocks.search(q, p));
      const hidden = r.hiddenCount ? ` · ${r.hiddenCount} masquée${plural(r.hiddenCount)}` : '';
      return {
        diagram: r.diagram,
        note: `Import Terraform : ${r.resourceCount} ressource${plural(r.resourceCount)}${hidden}`,
      };
    },
  });
}
