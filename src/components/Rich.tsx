// Turns "*word*" into emphasis WITHOUT using raw HTML, so text from the database can never inject markup.
export function Rich({ text, tag = 'em' }: { text: string; tag?: 'em' | 'b' }) {
  const parts = text.split(/(\*[^*]{1,60}\*)/g);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith('*') && p.endsWith('*') && p.length > 2
          ? tag === 'b' ? <b key={i}>{p.slice(1, -1)}</b> : <em key={i}>{p.slice(1, -1)}</em>
          : <span key={i}>{p}</span>,
      )}
    </>
  );
}
