/* lx-inventory NUI — vanilla JS on the LXR UI kit. Same messages in, same callbacks out as qb-inventory 2.x.
   Resource name comes from GetParentResourceName(), so the folder can be lx-inventory or qb-inventory. */
(() => {
    'use strict';
    const RES = typeof GetParentResourceName === 'function' ? GetParentResourceName() : 'qb-inventory';
    const post = (name, body) => fetch(`https://${RES}/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) })
        .then(r => r.json().catch(() => null)).catch(() => null);
    const $ = id => document.getElementById(id);
    const el = (tag, cls, html) => { const n = document.createElement(tag); if (cls) n.className = cls; if (html != null) n.innerHTML = html; return n; };
    const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const kg = g => (g / 1000).toFixed(1);

    // ─────────────────────────────────────────────── state
    const S = {
        open: false, maxWeight: 0, slots: 0,
        player: {}, playerLabel: 'Inventory',
        other: {}, otherName: '', otherLabel: 'Drop', otherMax: 1000000, otherSlots: 100, hasOther: false, isShop: false,
        amount: null,
        drag: null,          // { item, slot, inv, ghost }
        ctxItem: null,
        weapon: null, attachments: [],
        hotbar: [],
    };
    const inv = t => t === 'player' ? S.player : S.other;
    const weightOf = t => Object.values(inv(t)).reduce((a, i) => a + (i && i.weight ? i.weight * i.amount : 0), 0);
    const maxOf = t => t === 'player' ? S.maxWeight : S.otherMax;
    const slotsOf = t => t === 'player' ? S.slots : S.otherSlots;
    const amount = () => (S.amount !== null && S.amount > 0) ? S.amount : null;
    const nextFree = t => { for (let s = 1; s <= slotsOf(t); s++) if (!inv(t)[s]) return s; return null; };
    const fill = data => { const out = {}; if (!data) return out; (Array.isArray(data) ? data : Object.values(data)).forEach(i => { if (i && i.slot) out[i.slot] = i; }); return out; };

    // ─────────────────────────────────────────────── render
    function slotNode(item, slot, t, withLabel) {
        const n = el('div', 'slot' + (item ? ' has' : ''));
        n.dataset.slot = slot; n.dataset.inv = t;
        if (t === 'player' && slot <= 5) n.appendChild(el('span', 'slot-key', String(slot)));
        if (item) {
            const img = el('div', 'slot-img'); const i = el('img'); i.src = 'images/' + item.image; i.alt = ''; img.appendChild(i); n.appendChild(img);
            n.appendChild(el('span', 'slot-amount', 'x' + item.amount));
            if (S.isShop && t === 'other' && item.price != null) n.appendChild(el('span', 'slot-price', '$' + item.price));
            if (withLabel) n.appendChild(el('span', 'slot-label', esc(item.label)));
            const q = el('div', 'slot-quality');
            if (item.info && 'quality' in item.info) { const v = Math.max(0, Math.min(100, Number(item.info.quality))); const f = el('i', v <= 25 ? 'low' : v <= 75 ? 'mid' : ''); f.style.width = v + '%'; q.appendChild(f); }
            n.appendChild(q);
        }
        return n;
    }
    function renderGrid(t) {
        const grid = $(t === 'player' ? 'player-grid' : 'other-grid');
        const frag = document.createDocumentFragment();
        for (let s = 1; s <= slotsOf(t); s++) frag.appendChild(slotNode(inv(t)[s], s, t, false));
        grid.replaceChildren(frag);
        renderWeight(t);
    }
    function renderWeight(t) {
        const w = weightOf(t), m = maxOf(t), pct = m > 0 ? Math.min(100, (w / m) * 100) : 0;
        const cls = pct >= 90 ? 'bad' : pct >= 70 ? 'warn' : '';
        const label = $(t === 'player' ? 'player-weight' : 'other-weight'); label.textContent = `${kg(w)} / ${kg(m)} kg`; label.className = 'inv-weight lxr-mono ' + cls;
        const bar = $(t === 'player' ? 'player-meter' : 'other-meter'); bar.style.width = pct + '%'; bar.className = 'lxr-meter-fill ' + cls;
    }
    function renderAll() { renderGrid('player'); if (S.hasOther) renderGrid('other'); $('panel-other').classList.toggle('hidden', !S.hasOther); $('other-label').textContent = S.otherLabel; $('hint-rmb').textContent = S.isShop ? 'buy 1' : S.hasOther ? 'move' : 'menu'; }

    // ─────────────────────────────────────────────── open / update / close
    function openInventory(d) {
        if (S.hotbar.length) toggleHotbar({ open: false });
        S.open = true; S.maxWeight = d.maxweight || 0; S.slots = d.slots || 0;
        S.player = fill(d.inventory); S.other = {}; S.hasOther = false; S.isShop = false; S.otherName = ''; S.otherLabel = 'Drop';
        if (d.other) {
            S.other = fill(d.other.inventory); S.otherName = d.other.name || ''; S.otherLabel = d.other.label || 'Drop';
            S.otherMax = d.other.maxweight || 1000000; S.otherSlots = d.other.slots || 100; S.isShop = S.otherName.startsWith('shop-'); S.hasOther = true;
        }
        $('inventory').classList.remove('hidden'); renderAll();
    }
    function updateInventory(d) {
        S.player = fill(d.inventory);
        if (d.otherItems) S.other = fill(d.otherItems);
        renderAll();
        if (d.errorSlot) slotError(d.errorSlot, d.errorInventory === 'player' || !d.errorInventory ? 'player' : 'other');
    }
    function closeInventory() {
        clearDrag(); hideCtx(); hideTip(); closeAttachments();
        const name = S.otherName;
        S.open = false; S.player = {}; S.other = {}; S.hasOther = false; S.amount = null; $('amount').value = '';
        $('inventory').classList.add('hidden');
        post('CloseInventory', { name });
    }

    // ─────────────────────────────────────────────── server sync
    function sync(fromT, toT, fromSlot, toSlot, fromAmount, toAmount) {
        post('SetInventoryData', { fromInventory: fromT === 'other' ? S.otherName : fromT, toInventory: toT === 'other' ? S.otherName : toT, fromSlot, toSlot, fromAmount, toAmount });
    }
    function slotError(slot, t = 'player') {
        const n = document.querySelector(`#${t === 'player' ? 'player-grid' : 'other-grid'} [data-slot="${slot}"]`);
        if (n) { n.classList.add('error'); setTimeout(() => n.classList.remove('error'), 900); }
        post('PlayDropFail', {});
    }

    // ─────────────────────────────────────────────── moves (same rules as qb-inventory 2.x)
    function moveItem(srcT, srcSlot, dstT, dstSlot) {
        try {
            if (S.isShop && srcT === 'other' && dstT === 'other') return;
            const src = inv(srcT), dst = inv(dstT);
            const item = src[srcSlot]; if (!item) throw new Error('empty source');
            const n = amount() ?? item.amount; if (item.amount < n) throw new Error('not enough');
            if (srcT !== dstT && weightOf(dstT) + item.weight * n > maxOf(dstT)) throw new Error('too heavy');
            const target = dst[dstSlot];
            if (target) {
                if (target.name === item.name && target.unique) { slotError(srcSlot, srcT); return; }
                if (target.name === item.name) {
                    target.amount += n; item.amount -= n; if (item.amount <= 0) delete src[srcSlot];
                    sync(srcT, dstT, srcSlot, dstSlot, item.amount, n);
                } else {                                                  // swap
                    src[srcSlot] = target; dst[dstSlot] = item; target.slot = srcSlot; item.slot = dstSlot;
                    sync(srcT, dstT, srcSlot, dstSlot, item.amount, target.amount);
                }
            } else {
                item.amount -= n; if (item.amount <= 0) delete src[srcSlot];
                dst[dstSlot] = { ...item, amount: n, slot: dstSlot };
                sync(srcT, dstT, srcSlot, dstSlot, item.amount, n);
            }
            renderAll();
        } catch (e) { slotError(srcSlot, srcT); }
    }
    function quickMove(item, srcT) {                                     // right-click with two panels open
        const dstT = srcT === 'player' ? 'other' : 'player';
        const src = inv(srcT), dst = inv(dstT);
        const n = amount() ?? 1;
        const it = src[item.slot]; if (!it || it.amount < n) return slotError(item.slot, srcT);
        if (weightOf(dstT) + it.weight * n > maxOf(dstT)) return slotError(item.slot, srcT);
        let dstSlot;
        const stack = !it.unique && Object.values(dst).find(x => x && x.name === it.name);
        if (stack) { stack.amount += n; dstSlot = stack.slot; }
        else { dstSlot = nextFree(dstT); if (dstSlot === null) return slotError(item.slot, srcT); dst[dstSlot] = { ...it, amount: n, slot: dstSlot }; }
        it.amount -= n; if (it.amount <= 0) delete src[item.slot];
        renderAll(); sync(srcT, dstT, item.slot, dstSlot, it.amount, n);
    }
    async function purchase(dstSlot, srcSlot, item, n) {
        const ok = await post('AttemptPurchase', { item, amount: n || item.amount, shop: S.otherName });
        if (!ok) return slotError(srcSlot, 'other');
        const take = n ?? item.amount; if (item.amount < take) return slotError(srcSlot, 'other');
        const dst = S.player; let target = dst[dstSlot];
        if (!target || target.name !== item.name) {
            const found = Object.values(dst).find(x => x && x.name === item.name && !x.unique);
            if (found) found.amount += take;
            else { const free = nextFree('player'); if (free === null) return slotError(srcSlot, 'other'); dst[free] = { ...item, amount: take, slot: free }; }
        } else target.amount += take;
        item.amount -= take; if (item.amount <= 0) delete S.other[srcSlot];
        renderAll();
    }
    async function dropItem(item, qty) {
        const key = Object.keys(S.player).find(k => S.player[k] && S.player[k].slot === item.slot); if (!key) return;
        let n = qty === 'half' ? Math.ceil(item.amount / 2) : qty === 'all' ? item.amount : Number(qty) || 1; n = Math.min(n, item.amount);
        const dropped = { ...item, amount: n, slot: 1, inventory: 'other' };
        const res = await post('DropItem', { ...dropped, fromSlot: item.slot });
        if (!res) return slotError(item.slot);
        if (n >= item.amount) delete S.player[key]; else S.player[key].amount -= n;
        S.other = { 1: dropped }; S.otherName = res; S.otherLabel = res; S.hasOther = true; S.isShop = false; S.otherMax = 1000000; S.otherSlots = 100;
        renderAll();
    }
    async function giveItem(item, qty) {
        if (!Object.values(S.player).some(x => x && x.name === item.name)) return;
        const n = qty === 'half' ? Math.ceil(item.amount / 2) : qty === 'all' ? item.amount : Number(qty) || 1;
        if (n > item.amount) return;
        const ok = await post('GiveItem', { item, amount: n, slot: item.slot, info: item.info });
        if (!ok) return;
        S.player[item.slot].amount -= n; if (S.player[item.slot].amount <= 0) delete S.player[item.slot];
        renderAll();
    }
    async function useItem(item) {
        if (!item || item.useable === false || !S.player[item.slot]) return;
        await post('UseItem', { inventory: 'player', item });
        if (item.shouldClose) closeInventory();
    }
    function splitItem(item, t) {
        const ref = inv(t); if (!item || item.amount <= 1) return;
        const orig = Object.keys(ref).find(k => ref[k] === item); const free = nextFree(t);
        if (orig === undefined || free === null) return;
        const half = Math.ceil(item.amount / 2);
        ref[free] = { ...item, amount: half, slot: free }; ref[orig] = { ...item, amount: Math.floor(item.amount / 2) };
        renderAll(); sync(t, t, Number(orig), free, item.amount, half);
    }

    // ─────────────────────────────────────────────── drag & drop
    function startDrag(e, slot, t, src) {
        const item = inv(t)[slot]; if (!item || !src) return;
        const ghost = src.cloneNode(true); ghost.classList.add('ghost'); ghost.classList.remove('has');
        document.body.appendChild(ghost); src.classList.add('dragging');
        S.drag = { item, slot, inv: t, ghost, src };
        placeGhost(e); hideCtx(); hideTip();
    }
    function placeGhost(e) { const g = S.drag.ghost; g.style.left = (e.clientX - g.offsetWidth / 2) + 'px'; g.style.top = (e.clientY - g.offsetHeight / 2) + 'px'; }
    function clearDrag() { if (!S.drag) return; S.drag.ghost.remove(); S.drag.src.classList.remove('dragging'); document.querySelectorAll('.slot.over').forEach(n => n.classList.remove('over')); S.drag = null; }
    function endDrag(e) {
        const d = S.drag; if (!d) return;
        const under = document.elementsFromPoint(e.clientX, e.clientY);
        const target = under.find(n => n.classList && n.classList.contains('slot') && n.dataset.inv);
        if (target) {
            const t = target.dataset.inv, slot = Number(target.dataset.slot);
            if (!(t === d.inv && slot === d.slot)) {
                if (S.isShop && d.inv === 'other' && t === 'player') {
                    const ex = S.player[slot];
                    if (ex && (ex.name !== d.item.name || ex.unique)) slotError(d.slot, 'other'); else purchase(slot, d.slot, d.item, amount());
                } else moveItem(d.inv, d.slot, t, slot);
            }
        } else if (!S.hasOther && d.inv === 'player' && !under.some(n => n.classList && (n.classList.contains('inv-grid') || n.classList.contains('inv-panel')))) {
            dropItem(d.item, 'all');                                      // dragged out of the panel → drop on the ground
        }
        clearDrag();
    }

    // ─────────────────────────────────────────────── context menu · tooltip
    function showCtx(e, item) {
        S.ctxItem = item; const m = $('ctx');
        $('ctx-name').textContent = item.label; $('ctx-use').classList.toggle('hidden', !item.useable);
        const weapon = String(item.name).includes('weapon_'); $('ctx-serial').classList.toggle('hidden', !weapon); $('ctx-attach').classList.toggle('hidden', !weapon);
        m.classList.remove('hidden');
        const w = m.offsetWidth, h = m.offsetHeight; m.style.left = Math.min(e.clientX, innerWidth - w - 8) + 'px'; m.style.top = Math.min(e.clientY, innerHeight - h - 8) + 'px';
    }
    function hideCtx() { $('ctx').classList.add('hidden'); S.ctxItem = null; }
    $('ctx').addEventListener('click', e => {
        const b = e.target.closest('[data-act]'); if (!b || !S.ctxItem) return;
        const it = S.ctxItem, act = b.dataset.act, qty = b.dataset.qty;
        if (act === 'use') useItem(it); else if (act === 'give') giveItem(it, qty); else if (act === 'drop') dropItem(it, qty);
        else if (act === 'split') splitItem(it, 'player'); else if (act === 'serial') copySerial(it); else if (act === 'attach') openAttachments(it);
        hideCtx();
    });
    function tipHtml(item) {
        const desc = (item.info && item.info.description) || item.description || 'No description available.';
        let h = `<div class="tip-name">${esc(item.label)}</div><div class="tip-rule"></div>`;
        if (item.info && Object.keys(item.info).length && item.info.display !== false) {
            for (const [k, v] of Object.entries(item.info)) {
                if (k === 'description' || k === 'display') continue;
                const val = k === 'attachments' ? (Object.keys(v || {}).length ? 'yes' : 'no') : (typeof v === 'object' ? JSON.stringify(v) : v);
                h += `<div class="tip-kv"><b>${esc(k.replace(/_/g, ' '))}</b><span>${esc(val)}</span></div>`;
            }
            h += '<div class="tip-rule"></div>';
        }
        h += `<div class="tip-desc">${esc(desc).replace(/\n/g, '<br>')}</div><div class="tip-weight">${item.weight != null ? kg(item.weight) + ' kg' : '— kg'}</div>`;
        return h;
    }
    function showTip(e, item) { const t = $('tip'); t.innerHTML = tipHtml(item); t.classList.remove('hidden'); moveTip(e); }
    function moveTip(e) { const t = $('tip'); if (t.classList.contains('hidden')) return; const w = t.offsetWidth, h = t.offsetHeight; t.style.left = Math.min(e.clientX + 16, innerWidth - w - 8) + 'px'; t.style.top = Math.min(e.clientY + 16, innerHeight - h - 8) + 'px'; }
    function hideTip() { $('tip').classList.add('hidden'); }
    function copySerial(item) { const s = item.info && item.info.serie; if (!s) return; const ta = el('textarea'); ta.value = s; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); }

    // ─────────────────────────────────────────────── weapon attachments
    async function openAttachments(item) {
        S.weapon = item; S.attachments = [];
        $('attach-title').textContent = item.label; $('attach-weapon-img').src = 'images/' + item.image; $('attach-list').replaceChildren();
        $('attachments').classList.remove('hidden');
        const data = await post('GetWeaponData', { weapon: item.name, ItemData: item });
        S.attachments = (data && data.AttachmentData) || []; renderAttachments();
    }
    function renderAttachments() {
        const list = $('attach-list'); list.replaceChildren();
        S.attachments.forEach((a, i) => { const n = el('div', 'slot has'); const img = el('div', 'slot-img'); const im = el('img'); im.src = 'images/' + a.attachment + '.png'; img.appendChild(im); n.appendChild(img); n.appendChild(el('span', 'slot-label', esc(a.label || a.attachment))); n.addEventListener('click', () => removeAttachment(i)); list.appendChild(n); });
        if (!S.attachments.length) list.appendChild(el('div', 'lxr-mono inv-field-label', 'no attachments'));
    }
    async function removeAttachment(i) {
        const a = S.attachments[i]; if (!a || !S.weapon) return;
        S.attachments.splice(i, 1); renderAttachments();
        const res = await post('RemoveAttachment', { AttachmentData: a, WeaponData: S.weapon });
        if (!res) { S.attachments.splice(i, 0, a); renderAttachments(); return; }
        S.weapon = res.WeaponData || S.weapon; if (res.Attachments) { S.attachments = res.Attachments; renderAttachments(); }
        const free = nextFree('player'); if (free !== null && res.itemInfo) { res.itemInfo.amount = 1; S.player[free] = { ...res.itemInfo, slot: free }; renderAll(); }
    }
    function closeAttachments() { $('attachments').classList.add('hidden'); S.weapon = null; S.attachments = []; }
    $('attach-close').addEventListener('click', closeAttachments);

    // ─────────────────────────────────────────────── HUD: hotbar · item box · required
    function toggleHotbar(d) {
        const h = $('hotbar');
        if (d.open) { S.hotbar = d.items || []; h.replaceChildren(); for (let s = 1; s <= 5; s++) h.appendChild(slotNode(S.hotbar[s - 1] || null, s, 'player', true)); h.classList.remove('hidden'); }
        else { S.hotbar = []; h.classList.add('hidden'); }
    }
    let boxTimer = null;
    function itemBox(d) {
        const b = $('itembox'); const kind = d.type === 'add' ? 'Received' : d.type === 'use' ? 'Used' : 'Removed';
        $('itembox-kind').textContent = kind; $('itembox-kind').className = 'itembox-kind lxr-mono ' + kind.toLowerCase();
        $('itembox-img').src = 'images/' + d.item.image; $('itembox-label').textContent = d.item.label; $('itembox-amount').textContent = 'x' + (d.amount || 1);
        b.classList.remove('hidden', 'out'); clearTimeout(boxTimer);
        boxTimer = setTimeout(() => { b.classList.add('out'); setTimeout(() => b.classList.add('hidden'), 320); }, 3000);
    }
    function requiredItems(d) {
        const r = $('required');
        if (d.toggle) { r.replaceChildren(); (d.items || []).forEach(i => { const n = el('div', 'slot has'); const img = el('div', 'slot-img'); const im = el('img'); im.src = 'images/' + i.image; img.appendChild(im); n.appendChild(img); n.appendChild(el('span', 'slot-label', esc(i.label))); r.appendChild(n); }); r.classList.remove('hidden'); }
        else setTimeout(() => { r.classList.add('hidden'); r.replaceChildren(); }, 100);
    }

    // ─────────────────────────────────────────────── input wiring
    for (const gridId of ['player-grid', 'other-grid']) {
        const grid = $(gridId);
        grid.addEventListener('mousedown', e => {
            const n = e.target.closest('.slot'); if (!n || e.button === 1) return;
            e.preventDefault();
            const t = n.dataset.inv, slot = Number(n.dataset.slot), item = inv(t)[slot];
            if (e.button === 0) { if (e.shiftKey && item) splitItem(item, t); else if (item) startDrag(e, slot, t, n); }
            else if (e.button === 2 && item) {
                if (S.isShop && t === 'other') purchase(nextFree('player') || 1, slot, item, 1);
                else if (S.hasOther) quickMove(item, t);
                else showCtx(e, item);
            }
        });
        grid.addEventListener('dblclick', e => { const n = e.target.closest('.slot'); if (!n) return; const item = inv(n.dataset.inv)[Number(n.dataset.slot)]; if (item && n.dataset.inv === 'player') useItem(item); });
        grid.addEventListener('mouseover', e => { const n = e.target.closest('.slot'); if (!n || S.drag) return; const item = inv(n.dataset.inv)[Number(n.dataset.slot)]; if (item) showTip(e, item); });
        grid.addEventListener('mouseout', e => { if (!e.relatedTarget || !e.relatedTarget.closest || !e.relatedTarget.closest('.slot')) hideTip(); });
    }
    window.addEventListener('mousemove', e => {
        if (S.drag) { placeGhost(e); document.querySelectorAll('.slot.over').forEach(n => n.classList.remove('over')); const n = document.elementsFromPoint(e.clientX, e.clientY).find(x => x.classList && x.classList.contains('slot') && x.dataset.inv); if (n) n.classList.add('over'); }
        else moveTip(e);
    });
    window.addEventListener('mouseup', endDrag);
    window.addEventListener('mousedown', e => { if (e.button === 0 && !e.target.closest('#ctx')) hideCtx(); });
    window.addEventListener('contextmenu', e => e.preventDefault());
    window.addEventListener('keydown', e => { if ((e.key === 'Escape' || e.key === 'Tab') && S.open) { e.preventDefault(); closeInventory(); } });
    $('close').addEventListener('click', closeInventory);
    $('amount').addEventListener('input', e => { const v = parseInt(e.target.value, 10); S.amount = Number.isFinite(v) && v > 0 ? v : null; markQuick(); });
    $('amount-clear').addEventListener('click', () => { $('amount').value = ''; S.amount = null; markQuick(); });
    document.querySelectorAll('.inv-quick-btn').forEach(b => b.addEventListener('click', () => { const v = b.dataset.amt; S.amount = v ? Number(v) : null; $('amount').value = v; markQuick(); }));
    function markQuick() { document.querySelectorAll('.inv-quick-btn').forEach(b => b.classList.toggle('on', (b.dataset.amt || '') === (S.amount === null ? '' : String(S.amount)))); }

    // ─────────────────────────────────────────────── messages from the client script
    window.addEventListener('message', ({ data }) => {
        switch (data && data.action) {
            case 'open': openInventory(data); break;
            case 'close': closeInventory(); break;
            case 'update': updateInventory(data); break;
            case 'toggleHotbar': toggleHotbar(data); break;
            case 'itemBox': itemBox(data); break;
            case 'requiredItem': requiredItems(data); break;
            case 'RobMoney': break;                                       // legacy, handled in Lua
            default: if (data && data.action) console.warn('lx-inventory: unexpected action', data.action);
        }
    });
    window.LXInv = { state: S, open: openInventory, update: updateInventory, hotbar: toggleHotbar, itemBox, requiredItems };  // for the browser preview
})();
