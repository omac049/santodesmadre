import { clearsFloor, promotionFloorBps } from './offer-policy.mjs';
import {catalog} from './catalog.mjs';
import {getCustomerShippingQuote, withTimeout, MAX_STICKER_SHIPPING_SUBSIDY_CENTS} from './shipping.mjs';
import {matchesRuido} from './ruido-art.mjs';

const money = value => {
  const cents = Number(value) * 100;
  if (!/^[0-9]{1,6}(?:\.[0-9]{1,18})?$/.test(String(value)) ||
      Math.abs(cents - Math.round(cents)) > 0.000001) throw Error('Incomplete costs');
  return Math.round(cents);
};

// Exact per-address supplier estimates. Never trust prices, IDs or waivers from the client.
export async function reviewRuidoCart(items, destination, paidShipping, token, request, final = {}) {
  const headers = { Authorization: 'Bearer ' + token, 'X-PF-Store-Id': '19178238', 'Content-Type':'application/json' };
  async function call(path, body) {
    const response = await request('https://api.printful.com/' + path, withTimeout({
      headers, redirect:'manual',
      ...(body ? {method:'POST',body:JSON.stringify(body)} : {}),
    }));
    if (!response.ok) throw Error('Quote failed');
    const data = await response.json();
    if (data.code !== 200 || !data.result) throw Error('No quote');
    return data.result;
  }

  const products = new Map();
  for (const {id} of items) {
    const product = catalog[id];
    if (!product.ruido) continue;
    if (product.proofHold || !Number.isSafeInteger(product.productId)) return false;
    if (!products.has(product.productId)) {
      products.set(product.productId, await call('store/products/' + product.productId));
    }
    const p = products.get(product.productId);
    if (p.sync_product?.id !== product.productId || p.sync_product.is_ignored) return false;
    const matches = p.sync_variants.filter(v=>v.external_id===product.reference);
    const item = matches[0];
    if (matches.length!==1 || item.synced!==true || item.is_ignored || item.availability_status!=='active' ||
        (item.sync_product_id!==undefined && item.sync_product_id!==product.productId) || item.currency!=='USD' || item.id!==product.sync || money(item.retail_price)!==product.cents ||
        !matchesRuido(product,{...item,sync_variant_id:item.id})) return false;
  }
  const recipient = {country_code:'US', state_code:destination.state, zip:destination.zip};
  if (final.address1 && final.city) Object.assign(recipient,{address1:final.address1,city:final.city,name:'Cost check'});
  async function check(lines, shipping, buyerTax=0, offer=null) {
    const subtotal = lines.reduce((n,l)=>n+catalog[l.id].cents*l.quantity,0);
    const promoted=offer && (offer.free || offer.discount>0);
    const revenue = subtotal + shipping - (offer?.discount || 0);
    if(offer && (offer.subtotal!==subtotal || offer.revenue!==revenue || offer.shipping!==shipping)) return false;
    const {costs} = await call('orders/estimate-costs',{
      shipping:'STANDARD', recipient,
      items:lines.map(({id,quantity})=>({sync_variant_id:catalog[id].sync,quantity,retail_price:(catalog[id].cents/100).toFixed(2)})),
      retail_costs:{currency:'USD',shipping:(shipping/100).toFixed(2)},
    });
    if (costs?.currency!=='USD' || !Number.isSafeInteger(buyerTax) || buyerTax<0) return false;
    const total=money(costs.total), postage=money(costs.shipping), tax=money(costs.tax);
    const production=money(costs.subtotal), digitization=money(costs.digitization??0);
    const fees=money(costs.additional_fee??0)+money(costs.fulfillment_fee??0)+money(costs.vat??0);
    if (!total || !production || !postage || postage-(offer?.free ? offer.standard : shipping)>MAX_STICKER_SHIPPING_SUBSIDY_CENTS ||
        total<postage+tax || total<production+postage+tax+fees+digitization-money(costs.discount??0)-1) return false;
    const setup=Math.max(0,lines.reduce((n,l)=>n+(catalog[l.id].setup||0),0)-digitization);
    if (promoted) return clearsFloor(revenue, total + setup, buyerTax, promotionFloorBps(lines));
    const contribution=revenue-total-setup-30-Math.round((revenue+buyerTax)*29/1000);
    if (contribution*4>=revenue) return true;
    // Only the specific single-unit tee sizes and hats with approved exceptions.
    // Preserve the approved Phoenix minimum, expressed in rounded basis points.
    const floor=lines.length===1 && lines[0].quantity===1 && catalog[lines[0].id].exceptionBps;
    return Boolean(floor && Math.round(contribution*10000/revenue)>=floor);
  }
  if (!await check(items,paidShipping,final.buyerTax,final.offer)) return false;
  if (final.offer?.free || final.offer?.discount || (items.length===1 && items[0].quantity===1)) return true;
  for (const {id} of items) {
    const line=[{id,quantity:1}];
    const ship=await getCustomerShippingQuote(line,destination,token,request);
    if (!await check(line,ship.cents)) return false;
  }
  return true;
}
