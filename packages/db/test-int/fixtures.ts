import { randomUUID } from "node:crypto";
import type pg from "pg";

/** One fixture per app.* table. The meta-test fails if a table exists without an entry here. */
export interface Ctx {
  q: (sql: string, params?: unknown[]) => Promise<pg.QueryResult>;
  userId: string;
  roleId: string;
}

type Builder = (ctx: Ctx, tenantId: string, tag: string) => Promise<string>;

const one = async (ctx: Ctx, sql: string, params: unknown[]): Promise<string> =>
  (await ctx.q(`${sql} RETURNING id`, params)).rows[0].id as string;

/** An order with one line, a store, and a receipt against the order. */
async function goodsChain(
  ctx: Ctx,
  t: string,
  tag: string,
): Promise<{ receipt: string; line: string; item: string; place: string }> {
  const vendor = await one(ctx, "INSERT INTO app.vendors(tenant_id,name) VALUES ($1,$2)", [
    t,
    `GRN vendor ${tag} ${Math.random().toString(36).slice(2, 8)}`,
  ]);
  const order = await one(
    ctx,
    "INSERT INTO app.purchase_orders(tenant_id,vendor_id,currency,amounts,total_minor) VALUES ($1,$2,'INR','{}'::jsonb,0)",
    [t, vendor],
  );
  const item = await one(
    ctx,
    "INSERT INTO app.catalog_items(tenant_id,name,category,pricing,unit) VALUES ($1,$2,'material','unit','sheet')",
    [t, `GRN board ${tag} ${Math.random().toString(36).slice(2, 8)}`],
  );
  const line = await one(
    ctx,
    `INSERT INTO app.purchase_order_lines(tenant_id,purchase_order_id,position,catalog_item_id,description,unit,packs,price_minor,amount_minor)
     VALUES ($1,$2,0,$3,'Board','sheet',12,240000,2880000)`,
    [t, order, item],
  );
  const place = await one(
    ctx,
    "INSERT INTO app.stock_locations(tenant_id,name,kind) VALUES ($1,$2,'store')",
    [t, `GRN store ${tag} ${Math.random().toString(36).slice(2, 8)}`],
  );
  const receipt = await one(
    ctx,
    `INSERT INTO app.goods_receipts(tenant_id,number,kind,purchase_order_id,location_id,received_on)
     VALUES ($1,$2,'receipt',$3,$4,current_date)`,
    [t, `G${Math.random().toString(36).slice(2, 12)}`, order, place],
  );
  return { receipt, line, item, place };
}

/** An inspection of a project of its own. */
async function inspection(ctx: Ctx, t: string, tag: string): Promise<string> {
  return one(
    ctx,
    "INSERT INTO app.inspections(tenant_id,project_id,title,inspected_on) VALUES ($1,$2,'Before handover',current_date)",
    [t, await siteProject(ctx, t, tag)],
  );
}

/** A project of its own, for what happens on its site. */
async function siteProject(ctx: Ctx, t: string, tag: string): Promise<string> {
  const some = Math.random().toString(36).slice(2, 8);
  const client = await one(ctx, "INSERT INTO app.clients(tenant_id,name) VALUES ($1,$2)", [
    t,
    `Site of ${tag} ${some}`,
  ]);
  return one(ctx, "INSERT INTO app.projects(tenant_id,name,client_id) VALUES ($1,$2,$3)", [
    t,
    `Site ${tag} ${some}`,
    client,
  ]);
}

/** A project with a schedule of two tasks. */
async function scheduleChain(
  ctx: Ctx,
  t: string,
  tag: string,
): Promise<{ schedule: string; task: string; next: string }> {
  const some = Math.random().toString(36).slice(2, 8);
  const client = await one(ctx, "INSERT INTO app.clients(tenant_id,name) VALUES ($1,$2)", [
    t,
    `Planned for ${tag} ${some}`,
  ]);
  const project = await one(ctx, "INSERT INTO app.projects(tenant_id,name,client_id) VALUES ($1,$2,$3)", [
    t,
    `Planned ${tag} ${some}`,
    client,
  ]);
  const schedule = await one(
    ctx,
    "INSERT INTO app.project_schedules(tenant_id,project_id,start_on) VALUES ($1,$2,current_date)",
    [t, project],
  );
  const task = (position: number, name: string): Promise<string> =>
    one(
      ctx,
      `INSERT INTO app.schedule_tasks(tenant_id,project_id,position,name,duration_days,start_on,end_on)
       VALUES ($1,$2,$3,$4,1,current_date,current_date)`,
      [t, project, position, name],
    );
  return { schedule, task: await task(0, "Measure"), next: await task(1, "Design") };
}

/** A production order of a project of its own. */
async function productionOrder(ctx: Ctx, t: string, tag: string): Promise<string> {
  const some = Math.random().toString(36).slice(2, 8);
  const client = await one(ctx, "INSERT INTO app.clients(tenant_id,name) VALUES ($1,$2)", [
    t,
    `Made for ${tag} ${some}`,
  ]);
  const project = await one(ctx, "INSERT INTO app.projects(tenant_id,name,client_id) VALUES ($1,$2,$3)", [
    t,
    `Made ${tag} ${some}`,
    client,
  ]);
  return one(
    ctx,
    "INSERT INTO app.production_orders(tenant_id,number,project_id,title) VALUES ($1,$2,$3,'Wardrobes')",
    [t, `P-${tag.slice(0, 6)}-${some}`, project],
  );
}

/** A request for prices with one line and one vendor that was asked. */
async function rfqChain(
  ctx: Ctx,
  t: string,
  tag: string,
): Promise<{ rfq: string; line: string; asked: string }> {
  const some = (): string => Math.random().toString(36).slice(2, 8);
  const vendor = await one(ctx, "INSERT INTO app.vendors(tenant_id,name) VALUES ($1,$2)", [
    t,
    `Asked ${tag} ${some()}`,
  ]);
  const item = await one(
    ctx,
    "INSERT INTO app.catalog_items(tenant_id,name,category,pricing,unit) VALUES ($1,$2,'material','unit','sheet')",
    [t, `Asked for ${tag} ${some()}`],
  );
  const rfq = await one(ctx, "INSERT INTO app.rfqs(tenant_id,number,currency) VALUES ($1,$2,'INR')", [
    t,
    `R-${tag.slice(0, 6)}-${some()}`,
  ]);
  const line = await one(
    ctx,
    `INSERT INTO app.rfq_lines(tenant_id,rfq_id,position,catalog_item_id,description,unit,quantity)
     VALUES ($1,$2,0,$3,'Plywood','sheet',10)`,
    [t, rfq, item],
  );
  const asked = await one(ctx, "INSERT INTO app.rfq_vendors(tenant_id,rfq_id,vendor_id) VALUES ($1,$2,$3)", [
    t,
    rfq,
    vendor,
  ]);
  return { rfq, line, asked };
}

export const FIXTURES: Record<string, Builder> = {
  roles: (ctx, t, tag) =>
    one(ctx, "INSERT INTO app.roles(tenant_id,key,name) VALUES ($1,$2,$3)", [t, `r-${tag}`, `Role ${tag}`]),
  role_permissions: (ctx, t, tag) =>
    one(ctx, "INSERT INTO app.role_permissions(tenant_id,role_id,permission) VALUES ($1,$2,$3)", [
      t,
      ctx.roleId,
      `perm.${tag}`,
    ]),
  memberships: async (ctx, t, tag) => {
    const user =
      ctx.userId ||
      ((
        await ctx.q("INSERT INTO platform.users(email,keycloak_sub) VALUES ($1,$2) RETURNING id", [
          `${tag}@iso.example`,
          `sub-${tag}`,
        ])
      ).rows[0].id as string);
    return one(ctx, "INSERT INTO app.memberships(tenant_id,user_id,role_id) VALUES ($1,$2,$3)", [
      t,
      user,
      ctx.roleId,
    ]);
  },
  teams: (ctx, t, tag) =>
    one(ctx, "INSERT INTO app.teams(tenant_id,name) VALUES ($1,$2)", [t, `Team ${tag}`]),
  tenant_settings: (ctx, t, tag) =>
    one(ctx, "INSERT INTO app.tenant_settings(tenant_id,key,value) VALUES ($1,$2,$3)", [
      t,
      `k-${tag}`,
      '{"v":1}',
    ]),
  consents: (ctx, t, tag) =>
    one(
      ctx,
      "INSERT INTO app.consents(tenant_id,subject_kind,subject_ref,purpose,decision,text_version,locale) VALUES ($1,'visitor',$2,'ai_free_tier_data_use','granted','v1','en')",
      [t, `hash-${tag}`],
    ),
  magic_links: (ctx, t, tag) =>
    one(
      ctx,
      "INSERT INTO app.magic_links(tenant_id,token_hash,subject,purpose,host,expires_at) VALUES ($1,encode(sha256($2::bytea),'hex'),'client-1','portal_login','design.iso.example', now() + interval '15 minutes')",
      [t, `tok-${tag}`],
    ),
  leads: (ctx, t, tag) =>
    one(ctx, "INSERT INTO app.leads(tenant_id,name,phone,source) VALUES ($1,$2,'+919800000000','referral')", [
      t,
      `Lead ${tag}`,
    ]),
  pipeline_stages: (ctx, t, tag) =>
    one(ctx, "INSERT INTO app.pipeline_stages(tenant_id,name,position) VALUES ($1,$2,900)", [
      t,
      `Stage ${tag}`,
    ]),
  lost_reasons: (ctx, t, tag) =>
    one(ctx, "INSERT INTO app.lost_reasons(tenant_id,name,position) VALUES ($1,$2,900)", [
      t,
      `Reason ${tag}`,
    ]),
  lead_stage_events: async (ctx, t, tag) => {
    const lead = await one(ctx, "INSERT INTO app.leads(tenant_id,name) VALUES ($1,$2)", [t, `Moved ${tag}`]);
    return one(
      ctx,
      "INSERT INTO app.lead_stage_events(tenant_id,lead_id,to_stage_id) SELECT $1,$2,stage_id FROM app.leads WHERE id=$2",
      [t, lead],
    );
  },
  activities: async (ctx, t, tag) => {
    const lead = await one(ctx, "INSERT INTO app.leads(tenant_id,name) VALUES ($1,$2)", [t, `Called ${tag}`]);
    return one(
      ctx,
      "INSERT INTO app.activities(tenant_id,lead_id,kind,summary,done_at) VALUES ($1,$2,'call',$3,now())",
      [t, lead, `Spoke to ${tag}`],
    );
  },
  lead_imports: (ctx, t, tag) =>
    one(
      ctx,
      "INSERT INTO app.lead_imports(tenant_id,filename,total_rows,valid_rows,rows) VALUES ($1,$2,0,0,'[]')",
      [t, `${tag}.csv`],
    ),
  clients: (ctx, t, tag) =>
    one(ctx, "INSERT INTO app.clients(tenant_id,name) VALUES ($1,$2)", [t, `Client ${tag}`]),
  contacts: async (ctx, t, tag) => {
    const client = await one(ctx, "INSERT INTO app.clients(tenant_id,name) VALUES ($1,$2)", [t, `Co ${tag}`]);
    return one(ctx, "INSERT INTO app.contacts(tenant_id,client_id,name) VALUES ($1,$2,$3)", [
      t,
      client,
      `Contact ${tag}`,
    ]);
  },
  properties: async (ctx, t, tag) => {
    const client = await one(ctx, "INSERT INTO app.clients(tenant_id,name) VALUES ($1,$2)", [
      t,
      `Owner ${tag}`,
    ]);
    return one(ctx, "INSERT INTO app.properties(tenant_id,client_id,label) VALUES ($1,$2,$3)", [
      t,
      client,
      `Flat ${tag}`,
    ]);
  },
  projects: async (ctx, t, tag) => {
    const client = await one(ctx, "INSERT INTO app.clients(tenant_id,name) VALUES ($1,$2)", [t, `PC ${tag}`]);
    return one(ctx, "INSERT INTO app.projects(tenant_id,name,client_id) VALUES ($1,$2,$3)", [
      t,
      `Project ${tag}`,
      client,
    ]);
  },
  project_members: async (ctx, t, tag) => {
    const client = await one(ctx, "INSERT INTO app.clients(tenant_id,name) VALUES ($1,$2)", [t, `MC ${tag}`]);
    const project = await one(ctx, "INSERT INTO app.projects(tenant_id,name,client_id) VALUES ($1,$2,$3)", [
      t,
      `Team ${tag}`,
      client,
    ]);
    // The tenant's existing member (from the memberships fixture): another user would change what that suite counts.
    const user = (await ctx.q("SELECT user_id FROM app.memberships WHERE tenant_id=$1 LIMIT 1", [t])).rows[0]
      .user_id as string;
    return one(ctx, "INSERT INTO app.project_members(tenant_id,project_id,user_id) VALUES ($1,$2,$3)", [
      t,
      project,
      user,
    ]);
  },
  notifications: async (ctx, t, tag) => {
    const lead = await one(ctx, "INSERT INTO app.leads(tenant_id,name) VALUES ($1,$2)", [t, `Given ${tag}`]);
    const user = (await ctx.q("SELECT user_id FROM app.memberships WHERE tenant_id=$1 LIMIT 1", [t])).rows[0]
      .user_id as string;
    return one(
      ctx,
      "INSERT INTO app.notifications(tenant_id,user_id,kind,lead_id,subject) VALUES ($1,$2,'lead_assigned',$3,$4)",
      [t, user, lead, `Given ${tag}`],
    );
  },
  notification_preferences: async (ctx, t) => {
    // From inside another tenant no member is visible: any id will do there, the row is refused before it matters.
    const member = (await ctx.q("SELECT user_id FROM app.memberships WHERE tenant_id=$1 LIMIT 1", [t]))
      .rows[0] as { user_id: string } | undefined;
    const user = member?.user_id ?? randomUUID();
    return one(
      ctx,
      "INSERT INTO app.notification_preferences(tenant_id,user_id,kind,email) VALUES ($1,$2,'lead_assigned',false)",
      [t, user],
    );
  },
  message_templates: (ctx, t, tag) =>
    one(ctx, "INSERT INTO app.message_templates(tenant_id,name,bodies) VALUES ($1,$2,$3)", [
      t,
      `Template ${tag}`,
      '{"en":"Hello {name}"}',
    ]),
  push_subscriptions: async (ctx, t, tag) => {
    // From inside another tenant no member is visible: any id will do there, the row is refused before it matters.
    const member = (await ctx.q("SELECT user_id FROM app.memberships WHERE tenant_id=$1 LIMIT 1", [t]))
      .rows[0] as { user_id: string } | undefined;
    return one(
      ctx,
      "INSERT INTO app.push_subscriptions(tenant_id,user_id,endpoint,p256dh,auth) VALUES ($1,$2,$3,$4,$5)",
      [
        t,
        member?.user_id ?? randomUUID(),
        `https://push.example.test/${tag}`,
        "k".repeat(87),
        "s".repeat(22),
      ],
    );
  },
  catalog_items: (ctx, t, tag) =>
    one(
      ctx,
      "INSERT INTO app.catalog_items(tenant_id,name,category,pricing,unit) VALUES ($1,$2,'module','area','sqft')",
      [t, `Item ${tag}`],
    ),
  price_lists: (ctx, t, tag) =>
    one(
      ctx,
      "INSERT INTO app.price_lists(tenant_id,name,currency,valid_from) VALUES ($1,$2,'INR','2026-01-01')",
      [t, `List ${tag}`],
    ),
  price_list_items: async (ctx, t, tag) => {
    const item = await one(
      ctx,
      "INSERT INTO app.catalog_items(tenant_id,name,category,pricing,unit) VALUES ($1,$2,'service','lump_sum','ls')",
      [t, `Priced ${tag}`],
    );
    const list = await one(
      ctx,
      "INSERT INTO app.price_lists(tenant_id,name,currency,valid_from) VALUES ($1,$2,'INR','2026-01-01')",
      [t, `Prices ${tag}`],
    );
    return one(
      ctx,
      "INSERT INTO app.price_list_items(tenant_id,price_list_id,catalog_item_id,sell_minor) VALUES ($1,$2,$3,95000)",
      [t, list, item],
    );
  },
  quotes: async (ctx, t, tag) => (await quoteChain(ctx, t, tag)).quote,
  quote_versions: async (ctx, t, tag) => (await quoteChain(ctx, t, tag)).version,
  quote_sections: async (ctx, t, tag) => (await quoteChain(ctx, t, tag)).section,
  quote_lines: async (ctx, t, tag) => {
    const { section } = await quoteChain(ctx, t, tag);
    return one(
      ctx,
      "INSERT INTO app.quote_lines(tenant_id,section_id,position,description,kind,amount_minor) VALUES ($1,$2,0,$3,'lump_sum',100)",
      [t, section, `Line ${tag}`],
    );
  },
  quote_documents: async (ctx, t, tag) => {
    const { quote, version } = await quoteChain(ctx, t, tag);
    return one(
      ctx,
      "INSERT INTO app.quote_documents(tenant_id,quote_id,version_id,locale,input,input_hash) VALUES ($1,$2,$3,'en','{}'::jsonb,repeat('a',64))",
      [t, quote, version],
    );
  },
  contracts: async (ctx, t, tag) => {
    const { project, quote, version } = await quoteChain(ctx, t, tag);
    return one(
      ctx,
      `INSERT INTO app.contracts(tenant_id,project_id,quote_id,quote_version_id,number,currency,value,total_minor)
       VALUES ($1,$2,$3,$4,$5,'INR','{}'::jsonb,0)`,
      [t, project, quote, version, `C-${tag}`],
    );
  },
  vendors: (ctx, t, tag) =>
    one(ctx, "INSERT INTO app.vendors(tenant_id,name) VALUES ($1,$2)", [t, `Vendor ${tag}`]),
  vendor_prices: async (ctx, t, tag) => {
    const vendor = await one(ctx, "INSERT INTO app.vendors(tenant_id,name) VALUES ($1,$2)", [
      t,
      `Priced vendor ${tag}`,
    ]);
    const item = await one(
      ctx,
      "INSERT INTO app.catalog_items(tenant_id,name,category,pricing,unit) VALUES ($1,$2,'material','area','sqft')",
      [t, `Plywood ${tag}`],
    );
    return one(
      ctx,
      `INSERT INTO app.vendor_prices(tenant_id,vendor_id,catalog_item_id,currency,price_minor,pack_size,valid_from)
       VALUES ($1,$2,$3,'INR',240000,32,current_date)`,
      [t, vendor, item],
    );
  },
  stock_locations: (ctx, t, tag) =>
    one(ctx, "INSERT INTO app.stock_locations(tenant_id,name,kind) VALUES ($1,$2,'store')", [
      t,
      `Store ${tag}`,
    ]),
  stock_movements: async (ctx, t, tag) => {
    const place = await one(
      ctx,
      "INSERT INTO app.stock_locations(tenant_id,name,kind) VALUES ($1,$2,'store')",
      [t, `Ledger store ${tag}`],
    );
    const item = await one(
      ctx,
      "INSERT INTO app.catalog_items(tenant_id,name,category,pricing,unit) VALUES ($1,$2,'hardware','unit','no')",
      [t, `Hinge ${tag}`],
    );
    return one(
      ctx,
      `INSERT INTO app.stock_movements(tenant_id,location_id,catalog_item_id,kind,quantity,moved_on)
       VALUES ($1,$2,$3,'opening',40,current_date)`,
      [t, place, item],
    );
  },
  stock_reorder_levels: async (ctx, t, tag) => {
    const item = await one(
      ctx,
      "INSERT INTO app.catalog_items(tenant_id,name,category,pricing,unit) VALUES ($1,$2,'hardware','unit','no')",
      [t, `Handle ${tag}`],
    );
    return one(
      ctx,
      "INSERT INTO app.stock_reorder_levels(tenant_id,catalog_item_id,reorder_level) VALUES ($1,$2,10)",
      [t, item],
    );
  },
  catalog_item_materials: async (ctx, t, tag) => {
    const item = await one(
      ctx,
      "INSERT INTO app.catalog_items(tenant_id,name,category,pricing,unit) VALUES ($1,$2,'module','area','sqft')",
      [t, `Loft ${tag}`],
    );
    const material = await one(
      ctx,
      "INSERT INTO app.catalog_items(tenant_id,name,category,pricing,unit) VALUES ($1,$2,'material','unit','sheet')",
      [t, `Board ${tag}`],
    );
    return one(
      ctx,
      "INSERT INTO app.catalog_item_materials(tenant_id,catalog_item_id,material_item_id,per_unit) VALUES ($1,$2,$3,0.045)",
      [t, item, material],
    );
  },
  purchase_orders: async (ctx, t, tag) => {
    const vendor = await one(ctx, "INSERT INTO app.vendors(tenant_id,name) VALUES ($1,$2)", [
      t,
      `PO vendor ${tag}`,
    ]);
    return one(
      ctx,
      "INSERT INTO app.purchase_orders(tenant_id,vendor_id,currency,amounts,total_minor) VALUES ($1,$2,'INR','{}'::jsonb,0)",
      [t, vendor],
    );
  },
  purchase_order_lines: async (ctx, t, tag) => {
    const vendor = await one(ctx, "INSERT INTO app.vendors(tenant_id,name) VALUES ($1,$2)", [
      t,
      `PO line vendor ${tag}`,
    ]);
    const order = await one(
      ctx,
      "INSERT INTO app.purchase_orders(tenant_id,vendor_id,currency,amounts,total_minor) VALUES ($1,$2,'INR','{}'::jsonb,0)",
      [t, vendor],
    );
    const item = await one(
      ctx,
      "INSERT INTO app.catalog_items(tenant_id,name,category,pricing,unit) VALUES ($1,$2,'material','unit','sheet')",
      [t, `PO board ${tag}`],
    );
    return one(
      ctx,
      `INSERT INTO app.purchase_order_lines(tenant_id,purchase_order_id,position,catalog_item_id,description,unit,packs,price_minor,amount_minor)
       VALUES ($1,$2,0,$3,'Board','sheet',12,240000,2880000)`,
      [t, order, item],
    );
  },
  inspection_templates: (ctx, t, tag) =>
    one(ctx, "INSERT INTO app.inspection_templates(tenant_id,name,points) VALUES ($1,$2,'[]'::jsonb)", [
      t,
      `Checklist ${tag} ${Math.random().toString(36).slice(2, 8)}`,
    ]),
  inspections: (ctx, t, tag) => inspection(ctx, t, tag),
  inspection_points: async (ctx, t, tag) =>
    one(
      ctx,
      "INSERT INTO app.inspection_points(tenant_id,inspection_id,position,point) VALUES ($1,$2,0,'Doors align')",
      [t, await inspection(ctx, t, tag)],
    ),
  change_requests: async (ctx, t, tag) =>
    one(
      ctx,
      "INSERT INTO app.change_requests(tenant_id,project_id,seq,title) VALUES ($1,$2,1,'Add a loft')",
      [t, await siteProject(ctx, t, tag)],
    ),
  site_visits: async (ctx, t, tag) =>
    one(
      ctx,
      `INSERT INTO app.site_visits(tenant_id,project_id,visit_on,visitors,purpose)
       VALUES ($1,$2,current_date,'Mrs. Sangeetha','To see the kitchen')`,
      [t, await siteProject(ctx, t, tag)],
    ),
  designs: async (ctx, t, tag) =>
    one(ctx, "INSERT INTO app.designs(tenant_id,project_id,name) VALUES ($1,$2,'First look')", [
      t,
      await siteProject(ctx, t, tag),
    ]),
  design_rooms: async (ctx, t, tag) => {
    const design = await one(
      ctx,
      "INSERT INTO app.designs(tenant_id,project_id,name) VALUES ($1,$2,'First look')",
      [t, await siteProject(ctx, t, tag)],
    );
    return one(
      ctx,
      "INSERT INTO app.design_rooms(tenant_id,design_id,position,name,room_type) VALUES ($1,$2,0,'Bedroom','bedroom')",
      [t, design],
    );
  },
  design_items: async (ctx, t, tag) => {
    const design = await one(
      ctx,
      "INSERT INTO app.designs(tenant_id,project_id,name) VALUES ($1,$2,'First look')",
      [t, await siteProject(ctx, t, tag)],
    );
    const room = await one(
      ctx,
      "INSERT INTO app.design_rooms(tenant_id,design_id,position,name,room_type) VALUES ($1,$2,0,'Bedroom','bedroom')",
      [t, design],
    );
    return one(
      ctx,
      "INSERT INTO app.design_items(tenant_id,design_room_id,position,description) VALUES ($1,$2,0,'Wardrobe')",
      [t, room],
    );
  },
  ai_jobs: (ctx, t) =>
    one(
      ctx,
      `INSERT INTO app.ai_jobs(tenant_id,task,audience,consented,prompt_version,input,input_hash)
       VALUES ($1,'text.generate','staff',true,'deck-wording.v1','{}'::jsonb,repeat('b',64))`,
      [t],
    ),
  ai_usage: async (ctx, t) => {
    const job = await one(
      ctx,
      `INSERT INTO app.ai_jobs(tenant_id,task,audience,consented,prompt_version,input,input_hash)
       VALUES ($1,'text.generate','staff',true,'deck-wording.v1','{}'::jsonb,repeat('c',64))`,
      [t],
    );
    return one(
      ctx,
      `INSERT INTO app.ai_usage(tenant_id,job_id,task,provider,model,prompt_version,outcome)
       VALUES ($1,$2,'text.generate','groq','a-model','deck-wording.v1','ok')`,
      [t, job],
    );
  },
  portal_sessions: async (ctx, t, tag) => {
    const client = await one(ctx, "INSERT INTO app.clients(tenant_id,name) VALUES ($1,$2)", [
      t,
      `Portal ${tag}`,
    ]);
    return one(
      ctx,
      "INSERT INTO app.portal_sessions(tenant_id,client_id,token_hash,host,expires_at) VALUES ($1,$2,encode(sha256($3::bytea),'hex'),'portal.iso.example',now() + interval '1 day')",
      [t, client, `portal-${tag}-${t}`],
    );
  },
  plan_intakes: (ctx, t) =>
    one(
      ctx,
      "INSERT INTO app.plan_intakes(tenant_id,token_hash,locale,consent) VALUES ($1,repeat('f',64),'en','declined')",
      [t],
    ),
  plan_readings: (ctx, t) =>
    one(
      ctx,
      `INSERT INTO app.plan_readings(tenant_id,audience,source_key,source_type,source_sha256)
       VALUES ($1,'staff','tenants/x/floor_plan_source/y/z.png','image/png',repeat('d',64))`,
      [t],
    ),
  design_renders: async (ctx, t, tag) => {
    const design = await one(
      ctx,
      "INSERT INTO app.designs(tenant_id,project_id,name) VALUES ($1,$2,'First look')",
      [t, await siteProject(ctx, t, tag)],
    );
    return one(
      ctx,
      `INSERT INTO app.design_renders(tenant_id,design_id,title,quality,scene,camera,scene_hash)
       VALUES ($1,$2,'Living','draft','{}'::jsonb,'{}'::jsonb,repeat('a',64))`,
      [t, design],
    );
  },
  design_pictures: async (ctx, t, tag) => {
    const design = await one(
      ctx,
      "INSERT INTO app.designs(tenant_id,project_id,name) VALUES ($1,$2,'First look')",
      [t, await siteProject(ctx, t, tag)],
    );
    const file = await one(
      ctx,
      `INSERT INTO app.attachments(tenant_id,kind,entity_id,file_name,content_type,bytes,sha256,object_key)
       VALUES ($1,'design_picture',$2,'living.jpg','image/jpeg',10,repeat('a',64),$3)`,
      [t, design, `tenants/${t}/design_picture/${design}/${tag}.jpg`],
    );
    return one(
      ctx,
      "INSERT INTO app.design_pictures(id,tenant_id,design_id,position,title) VALUES ($2,$1,$3,0,'Living')",
      [t, file, design],
    );
  },
  floor_plans: async (ctx, t, tag) =>
    one(
      ctx,
      `INSERT INTO app.floor_plans(tenant_id,project_id,name,source_kind,schema_version,data)
       VALUES ($1,$2,'Flat','form',1,'{}'::jsonb)`,
      [t, await siteProject(ctx, t, tag)],
    ),
  floor_plan_rooms: async (ctx, t, tag) => {
    const plan = await one(
      ctx,
      `INSERT INTO app.floor_plans(tenant_id,project_id,name,source_kind,schema_version,data)
       VALUES ($1,$2,'Flat','form',1,'{}'::jsonb)`,
      [t, await siteProject(ctx, t, tag)],
    );
    return one(
      ctx,
      `INSERT INTO app.floor_plan_rooms(tenant_id,floor_plan_id,room_key,position,name,room_type,area_mm2)
       VALUES ($1,$2,'r1',0,'Bedroom','bedroom',11148364.8)`,
      [t, plan],
    );
  },
  project_handovers: async (ctx, t, tag) =>
    one(ctx, "INSERT INTO app.project_handovers(tenant_id,project_id) VALUES ($1,$2)", [
      t,
      await siteProject(ctx, t, tag),
    ]),
  site_items: async (ctx, t, tag) =>
    one(
      ctx,
      "INSERT INTO app.site_items(tenant_id,project_id,kind,seq,title) VALUES ($1,$2,'snag',1,'Door scratched')",
      [t, await siteProject(ctx, t, tag)],
    ),
  site_logs: async (ctx, t, tag) =>
    one(
      ctx,
      "INSERT INTO app.site_logs(tenant_id,project_id,log_date,work_done) VALUES ($1,$2,current_date,'Carcass fixed')",
      [t, await siteProject(ctx, t, tag)],
    ),
  site_attendance: async (ctx, t, tag) =>
    one(
      ctx,
      `INSERT INTO app.site_attendance(tenant_id,project_id,work_date,position,worker_name,status)
       VALUES ($1,$2,current_date,0,'Murugan','present')`,
      [t, await siteProject(ctx, t, tag)],
    ),
  project_schedules: async (ctx, t, tag) => (await scheduleChain(ctx, t, tag)).schedule,
  schedule_tasks: async (ctx, t, tag) => (await scheduleChain(ctx, t, tag)).task,
  schedule_dependencies: async (ctx, t, tag) => {
    const s = await scheduleChain(ctx, t, tag);
    return one(
      ctx,
      "INSERT INTO app.schedule_dependencies(tenant_id,task_id,depends_on_id) VALUES ($1,$2,$3)",
      [t, s.next, s.task],
    );
  },
  schedule_templates: (ctx, t, tag) =>
    one(ctx, "INSERT INTO app.schedule_templates(tenant_id,name,tasks) VALUES ($1,$2,'[]'::jsonb)", [
      t,
      `Plan ${tag} ${Math.random().toString(36).slice(2, 8)}`,
    ]),
  production_orders: (ctx, t, tag) => productionOrder(ctx, t, tag),
  production_order_items: async (ctx, t, tag) =>
    one(
      ctx,
      `INSERT INTO app.production_order_items(tenant_id,production_order_id,position,description,quantity,unit)
       VALUES ($1,$2,0,'Wardrobe',1,'no')`,
      [t, await productionOrder(ctx, t, tag)],
    ),
  production_stage_events: async (ctx, t, tag) =>
    one(
      ctx,
      `INSERT INTO app.production_stage_events(tenant_id,production_order_id,from_stage,to_stage)
       VALUES ($1,$2,'planned','cutting')`,
      [t, await productionOrder(ctx, t, tag)],
    ),
  cut_list_parts: async (ctx, t, tag) =>
    one(
      ctx,
      `INSERT INTO app.cut_list_parts(tenant_id,production_order_id,position,part,length_mm,width_mm,thickness_mm,quantity,material)
       VALUES ($1,$2,0,'Side',2100,560,18,2,'Plywood')`,
      [t, await productionOrder(ctx, t, tag)],
    ),
  rfqs: async (ctx, t, tag) => (await rfqChain(ctx, t, tag)).rfq,
  rfq_lines: async (ctx, t, tag) => (await rfqChain(ctx, t, tag)).line,
  rfq_vendors: async (ctx, t, tag) => (await rfqChain(ctx, t, tag)).asked,
  rfq_offers: async (ctx, t, tag) => {
    const r = await rfqChain(ctx, t, tag);
    return one(
      ctx,
      "INSERT INTO app.rfq_offers(tenant_id,rfq_vendor_id,rfq_line_id,price_minor) VALUES ($1,$2,$3,100)",
      [t, r.asked, r.line],
    );
  },
  goods_receipts: async (ctx, t, tag) => (await goodsChain(ctx, t, tag)).receipt,
  goods_receipt_lines: async (ctx, t, tag) => {
    const g = await goodsChain(ctx, t, tag);
    const movement = await one(
      ctx,
      `INSERT INTO app.stock_movements(tenant_id,location_id,catalog_item_id,kind,quantity,moved_on)
       VALUES ($1,$2,$3,'receipt',12,current_date)`,
      [t, g.place, g.item],
    );
    return one(
      ctx,
      `INSERT INTO app.goods_receipt_lines(tenant_id,goods_receipt_id,purchase_order_line_id,catalog_item_id,packs,quantity,stock_movement_id)
       VALUES ($1,$2,$3,$4,12,12,$5)`,
      [t, g.receipt, g.line, g.item, movement],
    );
  },
  change_orders: async (ctx, t, tag) => {
    const { project, quote, version } = await quoteChain(ctx, t, tag);
    const contract = await one(
      ctx,
      `INSERT INTO app.contracts(tenant_id,project_id,quote_id,quote_version_id,number,currency,value,total_minor)
       VALUES ($1,$2,$3,$4,$5,'INR','{}'::jsonb,0)`,
      [t, project, quote, version, `CO-${tag}`],
    );
    return one(
      ctx,
      `INSERT INTO app.change_orders(tenant_id,project_id,contract_id,seq,title,lines,currency,amounts,total_minor)
       VALUES ($1,$2,$3,1,'A swing','[]'::jsonb,'INR','{}'::jsonb,1180000)`,
      [t, project, contract],
    );
  },
  credit_notes: async (ctx, t, tag) => {
    const { project, quote, version } = await quoteChain(ctx, t, tag);
    const contract = await one(
      ctx,
      `INSERT INTO app.contracts(tenant_id,project_id,quote_id,quote_version_id,number,currency,value,total_minor)
       VALUES ($1,$2,$3,$4,$5,'INR','{}'::jsonb,0)`,
      [t, project, quote, version, `CC-${tag}`],
    );
    const invoice = await one(
      ctx,
      `INSERT INTO app.invoices(tenant_id,project_id,contract_id,kind,milestone_index,label,currency,amounts,total_minor)
       VALUES ($1,$2,$3,'tax_invoice',0,'Advance','INR','{}'::jsonb,100)`,
      [t, project, contract],
    );
    return one(
      ctx,
      `INSERT INTO app.credit_notes(tenant_id,project_id,invoice_id,number,currency,amounts,total_minor,reason,issue_date)
       VALUES ($1,$2,$3,$4,'INR','{}'::jsonb,-100,'Raised by mistake',current_date)`,
      [t, project, invoice, `N-${tag}`.slice(0, 16)],
    );
  },
  payments: async (ctx, t, tag) => {
    const { project, quote, version } = await quoteChain(ctx, t, tag);
    const contract = await one(
      ctx,
      `INSERT INTO app.contracts(tenant_id,project_id,quote_id,quote_version_id,number,currency,value,total_minor)
       VALUES ($1,$2,$3,$4,$5,'INR','{}'::jsonb,0)`,
      [t, project, quote, version, `CP-${tag}`],
    );
    const invoice = await one(
      ctx,
      `INSERT INTO app.invoices(tenant_id,project_id,contract_id,kind,milestone_index,label,currency,amounts,total_minor)
       VALUES ($1,$2,$3,'tax_invoice',0,'Advance','INR','{}'::jsonb,100)`,
      [t, project, contract],
    );
    return one(
      ctx,
      `INSERT INTO app.payments(tenant_id,project_id,invoice_id,receipt_number,amount_minor,currency,method,paid_on)
       VALUES ($1,$2,$3,$4,100,'INR','upi',current_date)`,
      [t, project, invoice, `R-${tag}`.slice(0, 16)],
    );
  },
  invoices: async (ctx, t, tag) => {
    const { project, quote, version } = await quoteChain(ctx, t, tag);
    const contract = await one(
      ctx,
      `INSERT INTO app.contracts(tenant_id,project_id,quote_id,quote_version_id,number,currency,value,total_minor)
       VALUES ($1,$2,$3,$4,$5,'INR','{}'::jsonb,0)`,
      [t, project, quote, version, `CI-${tag}`],
    );
    return one(
      ctx,
      `INSERT INTO app.invoices(tenant_id,project_id,contract_id,kind,milestone_index,label,currency,amounts,total_minor)
       VALUES ($1,$2,$3,'tax_invoice',0,'Advance','INR','{}'::jsonb,0)`,
      [t, project, contract],
    );
  },
  contract_templates: (ctx, t, tag) =>
    one(ctx, "INSERT INTO app.contract_templates(tenant_id,name,content) VALUES ($1,$2,'{}'::jsonb)", [
      t,
      `Wording ${tag}`,
    ]),
  contract_clauses: (ctx, t, tag) =>
    one(ctx, "INSERT INTO app.contract_clauses(tenant_id,title,body) VALUES ($1,$2,'One year.')", [
      t,
      `Clause ${tag}`,
    ]),
  attachments: (ctx, t, tag) =>
    one(
      ctx,
      "INSERT INTO app.attachments(tenant_id,kind,entity_id,file_name,content_type,bytes,sha256,object_key) VALUES ($1,'contract_signed_copy',gen_random_uuid(),'signed.pdf','application/pdf',10,repeat('c',64),$2)",
      [t, `tenants/${t}/contract_signed_copy/${tag}.pdf`],
    ),
  documents: (ctx, t) =>
    one(
      ctx,
      "INSERT INTO app.documents(tenant_id,kind,entity_id,locale,input,input_hash) VALUES ($1,'contract',gen_random_uuid(),'en','{}'::jsonb,repeat('b',64))",
      [t],
    ),
  quote_templates: (ctx, t, tag) =>
    one(ctx, "INSERT INTO app.quote_templates(tenant_id,name,content) VALUES ($1,$2,'{}'::jsonb)", [
      t,
      `Template ${tag}`,
    ]),
  audit_events: (ctx, t, tag) =>
    one(
      ctx,
      "INSERT INTO app.audit_events(tenant_id,actor_kind,action,entity_type,entity_id) VALUES ($1,'system','test.create','fixture',$2)",
      [t, tag],
    ),
};

/** A client, a project, a quote, its first version and a section: what any row of a quote hangs from. */
async function quoteChain(
  ctx: Ctx,
  t: string,
  tag: string,
): Promise<{ project: string; quote: string; version: string; section: string }> {
  const client = await one(ctx, "INSERT INTO app.clients(tenant_id,name) VALUES ($1,$2)", [t, `QC ${tag}`]);
  const project = await one(ctx, "INSERT INTO app.projects(tenant_id,name,client_id) VALUES ($1,$2,$3)", [
    t,
    `Quoted ${tag}`,
    client,
  ]);
  const quote = await one(ctx, "INSERT INTO app.quotes(tenant_id,project_id,number) VALUES ($1,$2,$3)", [
    t,
    project,
    `Q-${tag}`,
  ]);
  const version = await one(
    ctx,
    "INSERT INTO app.quote_versions(tenant_id,quote_id,version_no,currency,length_unit,area_unit) VALUES ($1,$2,1,'INR','ft','sqft')",
    [t, quote],
  );
  const section = await one(
    ctx,
    "INSERT INTO app.quote_sections(tenant_id,version_id,position,title) VALUES ($1,$2,0,$3)",
    [t, version, `Section ${tag}`],
  );
  return { project, quote, version, section };
}

export const newTag = (): string => randomUUID().slice(0, 8);
