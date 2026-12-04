import { useState } from 'react';

type InvoiceSpecimenProps = {
  className?: string;
};

export default function InvoiceSpecimen({ className = '' }: InvoiceSpecimenProps) {
  const [paid, setPaid] = useState(false);

  return (
    <figure className={`clarity-invoice ${paid ? 'is-paid' : ''} ${className}`.trim()} id="sample">
      <div className="clarity-invoice-top">
        <span>Clarity / Invoice</span>
        <span>No. 001</span>
      </div>

      <div className="clarity-invoice-parties">
        <div>
          <span className="clarity-invoice-label">From</span>
          <strong>Clarity Studio</strong>
          <p>Independent design &amp; code</p>
        </div>
        <div>
          <span className="clarity-invoice-label">To</span>
          <strong>Atlas &amp; Co.</strong>
          <p>Sample client</p>
        </div>
      </div>

      <table className="clarity-invoice-table">
        <thead>
          <tr>
            <th scope="col">Work</th>
            <th scope="col">Qty</th>
            <th scope="col">Amount</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>Brand direction</td>
            <td>1</td>
            <td>$4,800</td>
          </tr>
          <tr>
            <td>Website design</td>
            <td>1</td>
            <td>$6,200</td>
          </tr>
          <tr>
            <td>Development</td>
            <td>12 hrs</td>
            <td>$2,300</td>
          </tr>
        </tbody>
      </table>

      <div className="clarity-invoice-totals">
        <span>Subtotal</span>
        <span>$13,300</span>
        <span>Tax</span>
        <span>$0</span>
        <strong>Total</strong>
        <strong>$13,300</strong>
      </div>

      <div className="clarity-invoice-foot">
        <span>Due within 7 days</span>
        <button type="button" onClick={() => setPaid((value) => !value)}>
          {paid ? 'Paid — thank you' : 'Mark as paid'}
        </button>
      </div>

      <figcaption className="clarity-invoice-note">Sample invoice. Try “Mark as paid”.</figcaption>

      {paid ? (
        <span className="clarity-stamp" aria-live="polite">
          Paid
        </span>
      ) : null}
    </figure>
  );
}
