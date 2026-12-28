// Per-store colour and size lists: copying defaults into a store, and matching
// the names on variants to list entries.

const DEFAULT_BUSINESS_TYPES = ["garments"];

function badRequest(message) {
  return Object.assign(new Error(message), { statusCode: 400 });
}

function isText(value) {
  return typeof value === "string" && value.trim() !== "";
}

// Checks the shape of a { business_types, colors, sizes } request body.
function validateOptions({ business_types, colors, sizes }) {
  if (
    business_types !== undefined &&
    !(Array.isArray(business_types) && business_types.every(isText))
  ) {
    throw badRequest("business_types must be an array of names");
  }
  if (
    colors !== undefined &&
    !(Array.isArray(colors) && colors.every((c) => isText(c?.name)))
  ) {
    throw badRequest("colors must be an array of { name, hex?, family? }");
  }
  if (
    sizes !== undefined &&
    !(
      Array.isArray(sizes) &&
      sizes.every((s) => isText(s?.size_group) && isText(s?.label))
    )
  ) {
    throw badRequest("sizes must be an array of { size_group, label }");
  }
}

// Gives new size entries the spelling of a group the store already has, so
// "letter" and "Letter" don't become two groups.
async function findSizeGroup(client, store_id, size_group) {
  const result = await client.query(
    `SELECT size_group FROM store_sizes
     WHERE store_id = $1 AND lower(size_group) = lower($2) LIMIT 1`,
    [store_id, size_group.trim()]
  );
  return result.rows[0]?.size_group ?? size_group.trim();
}

// Links variants that only have a typed name to the list entry of that name.
// A label found in more than one size group is left unlinked.
async function linkVariants(client, store_id) {
  await client.query(
    `UPDATE variants v SET color_id = c.id
     FROM store_colors c
     WHERE v.store_id = $1 AND c.store_id = $1 AND v.color_id IS NULL
       AND lower(trim(v.colour)) = lower(c.name)`,
    [store_id]
  );
  await client.query(
    `UPDATE variants v SET size_id = m.id
     FROM (SELECT lower(label) AS key, (array_agg(id))[1] AS id
           FROM store_sizes WHERE store_id = $1
           GROUP BY lower(label) HAVING count(*) = 1) m
     WHERE v.store_id = $1 AND v.size_id IS NULL
       AND lower(trim(v.size)) = m.key`,
    [store_id]
  );
}

// Adds the default colours and sizes of each business type, plus any custom
// entries, to a store. Only ever adds: entries the store already has (including
// ones it renamed or hid) are left as they are. Call inside a transaction.
// Returns the updated store row, or null if there is no such store.
async function applyStoreOptions(client, store_id, options = {}) {
  validateOptions(options);
  const { colors = [], sizes = [] } = options;
  let { business_types } = options;
  if (business_types === undefined) {
    business_types =
      colors.length || sizes.length ? [] : DEFAULT_BUSINESS_TYPES;
  }
  const types = [...new Set(business_types.map((t) => t.trim()))];

  const storeResult = await client.query(
    "SELECT id FROM stores WHERE id = $1 FOR UPDATE",
    [store_id]
  );
  if (storeResult.rows.length === 0) return null;

  if (types.length > 0) {
    const known = await client.query(
      `SELECT used_for FROM master_colors
       UNION SELECT used_for FROM master_sizes`
    );
    const names = known.rows.map((r) => r.used_for);
    const unknown = types.filter((t) => !names.includes(t));
    if (unknown.length > 0) {
      throw badRequest(
        `unknown business type: ${unknown.join(", ")} (available: ${names.sort().join(", ")})`
      );
    }

    await client.query(
      `INSERT INTO store_colors (store_id, master_color_id, name, hex, family, sort_order)
       SELECT $1, m.id, m.name, m.hex, m.family, m.sort_order
       FROM master_colors m
       WHERE m.used_for = ANY($2::text[])
         AND NOT EXISTS (
           SELECT 1 FROM store_colors s
           JOIN master_colors sm ON sm.id = s.master_color_id
           WHERE s.store_id = $1 AND lower(sm.name) = lower(m.name))
       ORDER BY array_position($2::text[], m.used_for), m.sort_order
       ON CONFLICT DO NOTHING`,
      [store_id, types]
    );
    await client.query(
      `INSERT INTO store_sizes (store_id, master_size_id, size_group, label, sort_order)
       SELECT $1, m.id, m.size_group, m.label, m.sort_order
       FROM master_sizes m
       WHERE m.used_for = ANY($2::text[])
         AND NOT EXISTS (
           SELECT 1 FROM store_sizes s
           JOIN master_sizes sm ON sm.id = s.master_size_id
           WHERE s.store_id = $1 AND sm.size_group = m.size_group
             AND lower(sm.label) = lower(m.label))
       ORDER BY array_position($2::text[], m.used_for), m.size_group, m.sort_order
       ON CONFLICT DO NOTHING`,
      [store_id, types]
    );
  }

  for (const c of colors) {
    await client.query(
      `INSERT INTO store_colors (store_id, name, hex, family, sort_order)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT DO NOTHING`,
      [store_id, c.name.trim(), c.hex ?? null, c.family ?? null, c.sort_order ?? 100]
    );
  }
  for (const s of sizes) {
    await client.query(
      `INSERT INTO store_sizes (store_id, size_group, label, sort_order)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT DO NOTHING`,
      [
        store_id,
        await findSizeGroup(client, store_id, s.size_group),
        s.label.trim(),
        s.sort_order ?? 100,
      ]
    );
  }

  await linkVariants(client, store_id);

  const updated = await client.query(
    `UPDATE stores
     SET business_types = business_types || ARRAY(
       SELECT t FROM unnest($2::text[]) AS t WHERE t <> ALL(business_types))
     WHERE id = $1
     RETURNING *`,
    [store_id, types]
  );
  return updated.rows[0];
}

// Works out what to save for one colour or size on a variant. The typed name is
// always allowed and never adds a list entry. The id is filled in when it
// belongs to that name, or when exactly one entry has that name.
async function resolveEntry(client, { table, column, store_id, id, name }) {
  const key = String(name).trim().toLowerCase();

  if (id) {
    const result = await client.query(
      `SELECT id, ${column} AS name FROM ${table} WHERE id = $1 AND store_id = $2`,
      [id, store_id]
    );
    if (result.rows.length === 0) {
      throw badRequest(`${table} id ${id} not found for this store`);
    }
    // A different name means the user typed over an earlier pick, so the
    // id is out of date and the name wins.
    if (result.rows[0].name.toLowerCase() === key) {
      return result.rows[0];
    }
  }

  const matches = await client.query(
    `SELECT id FROM ${table} WHERE store_id = $1 AND lower(${column}) = $2 LIMIT 2`,
    [store_id, key]
  );
  return {
    id: matches.rows.length === 1 ? matches.rows[0].id : null,
    name,
  };
}

function resolveColor(client, store_id, id, name) {
  return resolveEntry(client, {
    table: "store_colors",
    column: "name",
    store_id,
    id,
    name,
  });
}

function resolveSize(client, store_id, id, name) {
  return resolveEntry(client, {
    table: "store_sizes",
    column: "label",
    store_id,
    id,
    name,
  });
}

module.exports = {
  DEFAULT_BUSINESS_TYPES,
  applyStoreOptions,
  findSizeGroup,
  resolveColor,
  resolveSize,
};
