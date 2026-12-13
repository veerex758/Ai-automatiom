'use client';

export default function PrintReceiptButton() {
  return <button className="primary-button" type="button" onClick={() => window.print()}>Print receipt</button>;
}
