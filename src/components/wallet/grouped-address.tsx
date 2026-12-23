/**
 * A wallet address in groups of four, easier to check against the sender's screen. The
 * groups are spaced by layout, not by characters, so copying or selecting gives the address
 * exactly as it is.
 */
export function GroupedAddress({ address }: { address: string }) {
  const groups = address.match(/.{1,4}/g) ?? [];
  return (
    <span dir="ltr" className="font-mono inline-flex flex-wrap justify-center gap-x-1.5">
      {groups.map((group, index) => (
        <span key={index}>{group}</span>
      ))}
    </span>
  );
}
