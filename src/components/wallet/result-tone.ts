/** A result on the wallet card in its direction color: the chip, and its figure and icon. */
export function heroResultTone(sign: 'positive' | 'negative' | 'zero') {
  if (sign === 'positive')
    return { chip: 'bg-profit-on-hero/15 ring-profit-on-hero/35', text: 'text-profit-on-hero' };
  if (sign === 'negative')
    return { chip: 'bg-loss-on-hero/15 ring-loss-on-hero/35', text: 'text-loss-on-hero' };
  return { chip: 'bg-on-hero/15 ring-on-hero/20', text: '' };
}
