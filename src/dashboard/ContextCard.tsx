import { Image as ImageIcon } from 'lucide-react';

import type { Breakdown } from '@/core/breakdown';

import { CHARS_PER_TOKEN, IMAGE_TOKENS } from '@/core/contextAdded';
import { percentOf } from '@/dashboard/costSplit';
import { formatInteger, formatPercent, formatTokens } from '@/dashboard/format';
import { InfoTip } from '@/dashboard/Tip';
import { useTip } from '@/dashboard/useTip';
import '@/dashboard/costs.css';
import '@/dashboard/tokens.css';

/** Tokens the tools' results added to the context, by tool, with the screenshots among them. */
export function ContextCard({ context }: { context: Breakdown['context'] }) {
  const tip = useTip();
  const { images, otherTools, tokens, tools } = context;
  const rows = [
    ...tools,
    ...(otherTools.count > 0 ? [{ name: `Other tools (${otherTools.count})`, images: otherTools.images, tokens: otherTools.tokens }] : []),
  ];
  const largest = Math.max(...rows.map(row => row.tokens));
  // A column of dashes tells nothing apart.
  const showImages = images > 0;

  return (
    <section className="card cost-card token-card">
      <div className="card-head">
        <h2>Where context grows</h2>
        <span className="card-subtitle">{`${formatTokens(tokens)} input tokens${showImages ? `, ${formatInteger(images)} ${images === 1 ? 'screenshot' : 'screenshots'}` : ''}`}</span>
        <InfoTip label="About the context size">
          {`Size of what each tool sent back into the conversation, estimated from its length: about ${CHARS_PER_TOKEN} characters per token, ${IMAGE_TOKENS.toLocaleString('en-US')} tokens per screenshot. It is what the results added, not what the calls cost.`}
        </InfoTip>
      </div>
      {rows.length === 0
        ? <p className="note">No tool results in this period.</p>
        : (
            <div className="cost-scroll">
              <table className="cost-table context-table">
                <thead>
                  <tr>
                    <th scope="col">Tool</th>
                    <th className="cost-bar" scope="col"><span className="visually-hidden">Relative size</span></th>
                    {showImages && <th scope="col">Screenshots</th>}
                    <th scope="col">Tokens added</th>
                    <th scope="col">Share</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(row => (
                    <tr key={row.name}>
                      <th scope="row"><span className="cost-name" {...tip(row.name)}>{row.name}</span></th>
                      <td className="cost-bar"><span className="share-track"><span className="share-fill" style={{ width: `${Math.max(1, percentOf(row.tokens, largest))}%` }} /></span></td>
                      {showImages && (
                        <td className={row.images > 0 ? 'cost-meta token-shots' : 'cost-meta token-shots token-none'}>
                          {row.images > 0
                            ? (
                                <span className="shot-count">
                                  <ImageIcon aria-hidden="true" size={14} />
                                  {formatInteger(row.images)}
                                </span>
                              )
                            : <span className="secondary">–</span>}
                        </td>
                      )}
                      <td className={row.images > 0 ? 'cost-meta cost-more token-tokens' : 'cost-meta token-tokens'}>{formatTokens(row.tokens)}</td>
                      <td className="cost-cost">{formatPercent(percentOf(row.tokens, tokens))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
    </section>
  );
}
