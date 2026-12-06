import assert from "node:assert/strict";
import crypto from "node:crypto";
import { once } from "node:events";
import test from "node:test";

const databaseUrl = process.env.DATABASE_URL;

class Session {
  constructor() {
    this.cookies = new Map();
  }

  async call(base, path, { method = "GET", body } = {}) {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        Origin: base,
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...(this.cookies.size
          ? { Cookie: [...this.cookies.values()].join("; ") }
          : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    for (const raw of response.headers.getSetCookie?.() || []) {
      const pair = raw.split(";")[0];
      this.cookies.set(pair.slice(0, pair.indexOf("=")), pair);
    }
    return { status: response.status, data: await response.json().catch(() => ({})) };
  }
}

test(
  "one workspace cannot read or mutate another workspace's invoices",
  { skip: !databaseUrl, timeout: 60_000 },
  async () => {
    const { default: app, pool } = await import("./app.mjs");
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const base = `http://127.0.0.1:${address.port}`;
    const stamp = Date.now();
    const password = "Tenant-isolation-123";
    const owner = new Session();
    const stranger = new Session();
    const ownerEmail = `tenant.owner.${stamp}@example.com`;
    const strangerEmail = `tenant.stranger.${stamp}@example.com`;

    try {
      for (const [session, name, email] of [
        [owner, "Tenant Owner", ownerEmail],
        [stranger, "Tenant Stranger", strangerEmail],
      ]) {
        const signup = await session.call(base, "/api/auth/signup", {
          method: "POST",
          body: { name, email, password },
        });
        assert.equal(signup.status, 201, JSON.stringify(signup.data));
      }

      const client = await owner.call(base, "/api/clients", {
        method: "POST",
        body: { name: "Private Client", email: "client@example.com", address: "1 Private Way" },
      });
      assert.equal(client.status, 201, JSON.stringify(client.data));

      const invoiceId = crypto.randomUUID();
      const invoice = {
        id: invoiceId,
        number: "INV-2026-9900",
        clientId: client.data.client.id,
        issueDate: "2026-12-06",
        dueDate: "2026-12-20",
        status: "sent",
        currency: "USD",
        items: [
          { id: "1", description: "Private retainer", quantity: 1, unitPrice: 500, taxable: true },
        ],
        taxType: "percent",
        taxValue: 0,
        discountType: "percent",
        discountValue: 0,
        shipping: 0,
        amountPaid: 0,
        template: "modern",
        layout: "portrait",
        notes: "Tenant isolation",
        terms: "Net 14",
        labels: {},
      };
      const created = await owner.call(base, "/api/invoices", {
        method: "POST",
        body: invoice,
      });
      assert.equal(created.status, 201, JSON.stringify(created.data));

      const strangerList = await stranger.call(base, "/api/invoices");
      assert.equal(strangerList.status, 200);
      assert.deepEqual(strangerList.data.invoices, []);

      const strangerRead = await stranger.call(base, `/api/invoices/${invoiceId}/reminders`);
      assert.equal(strangerRead.status, 404);

      const strangerWrite = await stranger.call(base, `/api/invoices/${invoiceId}`, {
        method: "PUT",
        body: { ...invoice, clientId: "", number: "INV-2026-9901" },
      });
      assert.equal(strangerWrite.status, 404);

      const strangerDelete = await stranger.call(base, `/api/invoices/${invoiceId}`, {
        method: "DELETE",
      });
      assert.equal(strangerDelete.status, 404);

      const ownerList = await owner.call(base, "/api/invoices");
      assert.equal(ownerList.status, 200);
      assert.equal(ownerList.data.invoices.length, 1);
      assert.equal(ownerList.data.invoices[0].id, invoiceId);
      assert.equal(ownerList.data.invoices[0].number, invoice.number);
    } finally {
      await Promise.all(
        [owner, stranger].map((session) =>
          session
            .call(base, "/api/account", {
              method: "DELETE",
              body: { password, confirm: "DELETE" },
            })
            .catch(() => null),
        ),
      );
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
      await pool.end();
    }
  },
);
