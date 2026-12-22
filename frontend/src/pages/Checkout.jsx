import { useNavigate, Link } from "react-router-dom";
import { useEffect, useState } from "react";
import { z } from "zod";
import { toast } from "sonner";
import CouponBox from "@/components/site/CouponBox";
import { Loader2, Lock, ArrowRight, MapPin, Settings2, Minus, Plus, ShieldCheck } from "lucide-react";
import { Section, Eyebrow } from "@/components/site/Section";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useCart } from "@/lib/cart";
import { useSettings } from "@/lib/settings";
import { useCustomerAuth } from "@/lib/customerAuth";
import { Captcha, captchaEnabled } from "@/components/site/Captcha";
import { normalizeIndianMobile } from "@/lib/phone";
import { formatINRFromPaise } from "@/lib/format";
import { createOrder } from "@/lib/queries";

const schema = z.object({
  customer_name: z.string().trim().min(2, "Name is required").max(100),
  customer_email: z.string().trim().min(1, "Email is required").email("Enter a valid email").max(255),
  customer_phone: z.string().trim().min(1, "Mobile number is required").refine((v) => normalizeIndianMobile(v), "Enter a valid 10-digit mobile number"),
  shipping_address_line1: z.string().trim().min(3, "Address is required").max(200),
  shipping_address_line2: z.string().trim().max(200).optional(),
  shipping_city: z.string().trim().min(2, "City is required").max(80),
  shipping_state: z.string().trim().min(2, "State is required").max(80),
  shipping_pincode: z.string().trim().regex(/^\d{4,10}$/, "Enter a valid pincode"),
  shipping_country: z.string().trim().min(2).max(80),
  notes: z.string().trim().max(500).optional(),
});

const empty = {
  customer_name: "", customer_email: "", customer_phone: "", shipping_address_line1: "", shipping_address_line2: "",
  shipping_city: "", shipping_state: "", shipping_pincode: "", shipping_country: "India", notes: "",
};

export default function Checkout() {
  const { items, subtotalPaise, discountPaise, coupon, totalPaise, updateQty } = useCart();
  const { customer } = useCustomerAuth();
  const navigate = useNavigate();
  const [values, setValues] = useState(empty);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [captchaToken, setCaptchaToken] = useState("");
  const [captchaReset, setCaptchaReset] = useState(0);
  const [selectedAddressId, setSelectedAddressId] = useState("");

  useEffect(() => {
    if (!customer) return;
    const addresses = customer.addresses || [];
    const defaultAddress = addresses.find((a) => a.isDefault) || addresses[0];
    setValues((v) => {
      const next = { ...v, customer_name: v.customer_name || customer.name || "", customer_email: v.customer_email || customer.email || "", customer_phone: v.customer_phone || customer.phone || "" };
      if (defaultAddress && !v.shipping_address_line1) {
        next.shipping_address_line1 = defaultAddress.line1 || ""; next.shipping_address_line2 = defaultAddress.line2 || "";
        next.shipping_city = defaultAddress.city || ""; next.shipping_state = defaultAddress.state || "";
        next.shipping_pincode = defaultAddress.postalCode || ""; next.shipping_country = defaultAddress.country || "India";
        setSelectedAddressId(String(defaultAddress.id || ""));
      }
      return next;
    });
  }, [customer]);

  function applySavedAddress(address) {
    if (!address) return;
    setSelectedAddressId(String(address.id || ""));
    setValues((v) => ({ ...v, shipping_address_line1: address.line1 || "", shipping_address_line2: address.line2 || "", shipping_city: address.city || "", shipping_state: address.state || "", shipping_pincode: address.postalCode || "", shipping_country: address.country || "India" }));
    setErrors({});
  }

  const set = (k) => (e) => { setValues((v) => ({ ...v, [k]: e.target.value })); setErrors((prev) => ({ ...prev, [k]: undefined })); };

  async function onSubmit(e) {
    e.preventDefault();
    if (items.length === 0) return toast.error("Your cart is empty.");
    if (items.some((l) => !Number.isInteger(l.qty) || l.qty < 1)) return toast.error("Quantity must be at least 1.");
    if (captchaEnabled && !captchaToken) return toast.error("Please complete the CAPTCHA.");
    const parsed = schema.safeParse(values);
    if (!parsed.success) {
      const fieldErrors = {}; for (const issue of parsed.error.issues) { const key = issue.path[0]; if (!fieldErrors[key]) fieldErrors[key] = issue.message; }
      setErrors(fieldErrors); toast.error("Please review the highlighted fields."); return;
    }

    setBusy(true);
    try {
      const order = await createOrder({
        customerName: parsed.data.customer_name, customerEmail: parsed.data.customer_email, customerPhone: normalizeIndianMobile(parsed.data.customer_phone),
        shippingAddress: { line1: parsed.data.shipping_address_line1, line2: parsed.data.shipping_address_line2, city: parsed.data.shipping_city, state: parsed.data.shipping_state, pincode: parsed.data.shipping_pincode, country: parsed.data.shipping_country },
        cartItems: items.map((l) => ({ productId: l.productId, quantity: l.qty })), notes: parsed.data.notes, paymentMethod: "icici", couponCode: coupon?.code || undefined, captchaToken: captchaToken || undefined,
      });

      if (order.paymentMethod === "icici") {
        // ICICI Standard Mode: backend already called Initiate Sale and stores redirectURI/tranCtx.
        // Only the per-order bridge signature is sent by the browser; the ICICI secret never leaves the server.
        const form = document.createElement("form");
        form.method = "POST"; form.action = order.gatewayConfig.redirectUrl;
        for (const [k, v] of Object.entries({ orderNumber: order.orderNumber, requestHash: order.gatewayConfig.requestHash })) {
          const input = document.createElement("input"); input.type = "hidden"; input.name = k; input.value = v; form.appendChild(input);
        }
        document.body.appendChild(form); form.submit(); return;
      }
      throw new Error(`Unsupported payment method: ${order.paymentMethod}`);
    } catch (err) { toast.error(err.message || "We couldn't place your order. Please try again."); setCaptchaToken(""); setCaptchaReset((n) => n + 1); setBusy(false); }
  }

  if (items.length === 0) return <Section className="pt-14 pb-24 text-center"><Eyebrow>Checkout</Eyebrow><h1 className="mt-4 font-display text-3xl text-foreground sm:text-4xl">Your cart is empty</h1><p className="mt-2 text-muted-foreground">Add a product before checking out.</p><Button asChild className="mt-6 rounded-full bg-primary text-primary-foreground hover:bg-primary/90"><Link to="/products">Browse products</Link></Button></Section>;

  return (
    <Section className="pt-14 pb-24">
      <Eyebrow>Checkout</Eyebrow><h1 className="mt-4 font-display text-4xl font-semibold text-foreground sm:text-5xl">Checkout</h1><p className="mt-2 text-muted-foreground">No account needed. Fields marked * are required — our team may call your mobile number to confirm the order.</p>
      <form onSubmit={onSubmit} className="mt-10 grid gap-8 lg:grid-cols-[1fr_380px] lg:items-start">
        <div className="space-y-8">
          <Card title="Contact details"><Field id="customer_name" label="Full name *" value={values.customer_name} onChange={set("customer_name")} error={errors.customer_name} autoComplete="name" /><div className="grid gap-4 sm:grid-cols-2"><Field id="customer_email" label="Email *" type="email" value={values.customer_email} onChange={set("customer_email")} error={errors.customer_email} autoComplete="email" /><Field id="customer_phone" label="Mobile number *" type="tel" inputMode="numeric" value={values.customer_phone} onChange={set("customer_phone")} error={errors.customer_phone} autoComplete="tel" /></div></Card>
          <Card title="Shipping address">
            {(customer?.addresses || []).length > 0 && <div className="rounded-2xl border border-primary/15 bg-primary/5 p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-sm font-medium text-foreground">Saved addresses</p><p className="text-xs text-muted-foreground">Your profile address is selected automatically.</p></div><Button asChild type="button" variant="outline" size="sm" className="rounded-full"><Link to="/profile"><Settings2 className="mr-2 h-4 w-4" /> Manage up to 3</Link></Button></div><div className="mt-3 grid gap-2 sm:grid-cols-3">{(customer?.addresses || []).map((a) => <button key={a.id || a.label} type="button" onClick={() => applySavedAddress(a)} className={`rounded-2xl border p-3 text-left transition ${selectedAddressId === String(a.id || "") ? "border-primary bg-background shadow-sm" : "border-border bg-background hover:border-primary/40"}`}><div className="flex items-center gap-2 text-sm font-medium"><MapPin className="h-4 w-4 text-primary" />{a.label}</div><div className="mt-1 line-clamp-2 text-xs text-muted-foreground">{a.line1}, {a.city}, {a.state} {a.postalCode}</div></button>)}</div></div>}
            <Field id="shipping_address_line1" label="Address line 1 *" value={values.shipping_address_line1} onChange={set("shipping_address_line1")} error={errors.shipping_address_line1} autoComplete="address-line1" /><Field id="shipping_address_line2" label="Address line 2 (optional)" value={values.shipping_address_line2 || ""} onChange={set("shipping_address_line2")} error={errors.shipping_address_line2} autoComplete="address-line2" /><div className="grid gap-4 sm:grid-cols-2"><Field id="shipping_city" label="City *" value={values.shipping_city} onChange={set("shipping_city")} error={errors.shipping_city} autoComplete="address-level2" /><Field id="shipping_state" label="State *" value={values.shipping_state} onChange={set("shipping_state")} error={errors.shipping_state} autoComplete="address-level1" /></div><div className="grid gap-4 sm:grid-cols-2"><Field id="shipping_pincode" label="Pincode *" value={values.shipping_pincode} onChange={set("shipping_pincode")} error={errors.shipping_pincode} autoComplete="postal-code" inputMode="numeric" /><Field id="shipping_country" label="Country" value={values.shipping_country} onChange={set("shipping_country")} error={errors.shipping_country} autoComplete="country-name" /></div>
          </Card>
          <Card title="Order notes (optional)"><Label htmlFor="notes" className="text-sm text-foreground">Delivery instructions</Label><Textarea id="notes" value={values.notes || ""} onChange={set("notes")} placeholder="e.g. Please call before delivery" className="mt-2 min-h-24 rounded-2xl border-border bg-background" /></Card>
          <Card title="Payment"><div className="flex items-center gap-3 rounded-2xl border border-primary bg-primary/5 px-4 py-3 text-sm"><ShieldCheck className="h-5 w-5 shrink-0 text-primary" /><div><p className="font-medium text-foreground">Online payment</p><p className="text-xs text-muted-foreground">You'll be taken to the secure ICICI Bank payment page. Your order is confirmed only after payment succeeds.</p></div></div></Card>
        </div>
        <aside className="sticky top-24 space-y-4 rounded-3xl border border-border bg-card p-6 shadow-[var(--shadow-soft)]"><h2 className="font-display text-2xl text-foreground">Order summary</h2><ul className="divide-y divide-border/60">{items.map((l) => <li key={l.productId} className="flex items-start gap-3 py-3"><div className="h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-muted"><img src={l.image} alt={l.name} className="h-full w-full object-cover" /></div><div className="min-w-0 flex-1"><p className="truncate text-sm font-medium text-foreground">{l.name}</p><div className="mt-1 inline-flex items-center rounded-full border border-border" aria-label={`Quantity for ${l.name}`}><button type="button" aria-label="Decrease quantity" disabled={l.qty <= 1} onClick={() => updateQty(l.productId, l.qty - 1)} className="grid h-7 w-7 place-items-center disabled:opacity-40"><Minus className="h-3 w-3" /></button><span className="min-w-6 text-center text-xs font-medium" aria-live="polite">{l.qty}</span><button type="button" aria-label="Increase quantity" disabled={l.qty >= 50} onClick={() => updateQty(l.productId, l.qty + 1)} className="grid h-7 w-7 place-items-center disabled:opacity-40"><Plus className="h-3 w-3" /></button></div></div><p className="text-sm font-medium text-foreground">{formatINRFromPaise(l.unitPricePaise * l.qty)}</p></li>)}</ul><dl className="space-y-2 border-t border-border pt-3 text-sm"><div className="flex justify-between"><dt className="text-muted-foreground">Subtotal</dt><dd>{formatINRFromPaise(subtotalPaise)}</dd></div>{discountPaise > 0 && <div className="flex justify-between"><dt className="text-muted-foreground">Discount</dt><dd className="text-emerald-700">-{formatINRFromPaise(discountPaise)}</dd></div>}</dl><CouponBox /><div className="flex items-center justify-between border-t border-border pt-3"><span className="font-display text-lg text-foreground">Total</span><span className="font-display text-2xl font-semibold text-primary">{formatINRFromPaise(totalPaise)}</span></div><Captcha onToken={setCaptchaToken} resetKey={captchaReset} /><Button type="submit" size="lg" disabled={busy || (captchaEnabled && !captchaToken)} className="w-full rounded-full bg-primary py-6 text-base text-primary-foreground shadow-[var(--shadow-elegant)] hover:bg-primary/90">{busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Lock className="mr-2 h-4 w-4" />}{busy ? "Redirecting to payment..." : "Pay securely"}{!busy && <ArrowRight className="ml-2 h-4 w-4" />}</Button><p className="text-xs text-muted-foreground">By placing the order you agree to our terms. Your order is confirmed once the online payment succeeds.</p></aside>
      </form>
    </Section>
  );
}

function Card({ title, children }) { return <section className="space-y-4 rounded-3xl border border-border bg-card p-6 shadow-[var(--shadow-soft)] sm:p-7"><h2 className="font-display text-xl text-foreground">{title}</h2><div className="space-y-4">{children}</div></section>; }
function Field({ id, label, value, onChange, error, type = "text", autoComplete, inputMode }) { return <div><Label htmlFor={id} className="text-sm text-foreground">{label}</Label><Input id={id} type={type} value={value} onChange={onChange} autoComplete={autoComplete} inputMode={inputMode} aria-invalid={!!error} className="mt-2 h-11 rounded-full border-border bg-background px-4" />{error && <p className="mt-1.5 text-xs text-destructive">{error}</p>}</div>; }
