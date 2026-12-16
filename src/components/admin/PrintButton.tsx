'use client';
export function PrintButton() {
  return <p className="noprint"><button className="btn small solid" onClick={() => window.print()}>Print or save as PDF</button></p>;
}
