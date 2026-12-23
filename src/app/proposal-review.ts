// Review of one agent proposal inside the editor (#236, #275). The chat dock shows what this returns; this file owns
// how groups are compared, accepted or rejected. First the plain card; review and apply follow.
import type { Editor } from './editor.ts';
import type { Proposal } from './proposals.ts';

export function proposalCard(_ed: Editor, proposal: Proposal): HTMLElement {
  const card = document.createElement('section');
  card.className = 'proposal-card';
  card.textContent = `${proposal.title}: ${proposal.reason}`;
  return card;
}
