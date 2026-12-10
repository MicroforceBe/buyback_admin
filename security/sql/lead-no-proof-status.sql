-- 10/12 (Olivier): nieuwe status check_failed_ownership.
alter table public.buyback_leads drop constraint if exists buyback_leads_status_check;
alter table public.buyback_leads add constraint buyback_leads_status_check check (status = any (array['new','label_created','reminder_1_dropoff','reminder_2_dropoff','reminder_3_dropoff','received_store','reminder_1_ship','reminder_2_ship','reminder_3_ship','shipment_received','check_passed','check_failed_technical','check_failed_grading','check_failed_ownership','done','cancelled']));
-- 10/12 (Olivier): status Afgekeurd, geen bewijs van eigendom. Mails per levering (binnengebracht / opgestuurd), NL/FR/EN.
insert into public.buyback_email_templates (key, language, subject, body_html) values ('check_failed_ownership_dropoff', 'nl', 'We kunnen je {{model}} niet aankopen – {{order_code}}', '<!DOCTYPE html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#eef3f7;font-family:Arial,Helvetica,sans-serif;color:#0b1f33;">
<div style="display:none;max-height:0;overflow:hidden;">Zonder bewijs van eigendom kunnen we je toestel niet aankopen.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef3f7;"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:100%;background:#ffffff;border-radius:16px;overflow:hidden;">
<tr><td style="padding:24px 28px 18px;border-bottom:4px solid #1fade4;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td><img src="{{logo_url}}" width="170" alt="Microforce" style="display:block;border:0;"></td>
<td align="right" style="font-size:13px;color:#4a5b6b;">Referentie<br><b style="font-size:16px;color:#0b1f33;">{{order_code}}</b></td></tr></table></td></tr>
<tr><td style="padding:22px 28px 0;"><h1 style="margin:0 0 10px;font-size:24px;line-height:1.25;color:#0b1f33;">We kunnen je {{model}} niet aankopen</h1><p style="margin:0;font-size:16px;line-height:1.6;color:#4a5b6b;">Je kon geen bewijs van eigendom voorleggen voor je {{model}}. Zonder dat bewijs kunnen we het toestel niet aankopen. Je aanvraag is daarom afgesloten en er volgt geen uitbetaling.</p></td></tr>
<tr><td style="padding:20px 28px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f7fa;border-radius:14px;"><tr><td style="padding:16px 18px;font-size:15px;line-height:1.6;color:#0b1f33;"><b>Je toestel ophalen</b><br>Je kan je toestel ophalen in de winkel waar je het binnenbracht. Vermeld daar je referentie {{order_code}}.</td></tr></table></td></tr>
<tr><td style="padding:12px 28px 0;">{{shop_card}}</td></tr>
<tr><td style="padding:20px 28px 0;"><p style="margin:0;font-size:15px;line-height:1.6;color:#4a5b6b;">Vind je toch nog een aankoopfactuur of een bewijs van je provider? Antwoord dan op deze mail, dan bekijken we het opnieuw.</p></td></tr>
<tr><td style="padding:26px 28px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#e6f6fd;border-radius:14px;"><tr>
<td width="76" style="padding:14px;"><img src="https://cdn.shopify.com/s/files/1/0773/4293/3324/files/micro-mike-mail.png?v=1794481289" width="56" alt="Micro Mike" style="display:block;border:0;"></td>
<td style="padding:14px 16px 14px 0;font-size:15px;line-height:1.5;color:#0b1f33;"><b>Vragen?</b> Antwoord gewoon op deze mail. Vermeld je referentie <b>{{order_code}}</b>, dan helpen we je meteen verder.</td></tr></table></td></tr>
<tr><td style="padding:18px 28px 24px;background:#0b1f33;color:#c9d5e0;font-size:12px;line-height:1.6;" align="center">Microforce BV · Brusselsesteenweg 441, 9050 Gentbrugge<br>
<a href="https://microforce.be/pages/algemene-voorwaarden" style="color:#ffffff;">Algemene voorwaarden</a> · <a href="https://microforce.be/pages/privacybeleid" style="color:#ffffff;">Privacybeleid</a> · <a href="https://microforce.be/pages/buyback" style="color:#ffffff;">Toestel verkopen</a></td></tr>
</table></td></tr></table></body></html>') on conflict (key, language) do update set subject = excluded.subject, body_html = excluded.body_html;
insert into public.buyback_email_templates (key, language, subject, body_html) values ('check_failed_ownership_ship', 'nl', 'We kunnen je {{model}} niet aankopen – {{order_code}}', '<!DOCTYPE html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#eef3f7;font-family:Arial,Helvetica,sans-serif;color:#0b1f33;">
<div style="display:none;max-height:0;overflow:hidden;">Zonder bewijs van eigendom kunnen we je toestel niet aankopen.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef3f7;"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:100%;background:#ffffff;border-radius:16px;overflow:hidden;">
<tr><td style="padding:24px 28px 18px;border-bottom:4px solid #1fade4;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td><img src="{{logo_url}}" width="170" alt="Microforce" style="display:block;border:0;"></td>
<td align="right" style="font-size:13px;color:#4a5b6b;">Referentie<br><b style="font-size:16px;color:#0b1f33;">{{order_code}}</b></td></tr></table></td></tr>
<tr><td style="padding:22px 28px 0;"><h1 style="margin:0 0 10px;font-size:24px;line-height:1.25;color:#0b1f33;">We kunnen je {{model}} niet aankopen</h1><p style="margin:0;font-size:16px;line-height:1.6;color:#4a5b6b;">Je kon geen bewijs van eigendom voorleggen voor je {{model}}. Zonder dat bewijs kunnen we het toestel niet aankopen. Je aanvraag is daarom afgesloten en er volgt geen uitbetaling.</p></td></tr>
<tr><td style="padding:20px 28px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f7fa;border-radius:14px;"><tr><td style="padding:16px 18px;font-size:15px;line-height:1.6;color:#0b1f33;"><b>We sturen je toestel terug</b><br>We sturen je toestel terug naar het adres dat je bij je aanvraag opgaf. We laten je weten wanneer het pakket vertrekt.</td></tr></table></td></tr>
<tr><td style="padding:20px 28px 0;"><p style="margin:0;font-size:15px;line-height:1.6;color:#4a5b6b;">Vind je toch nog een aankoopfactuur of een bewijs van je provider? Antwoord dan op deze mail, dan bekijken we het opnieuw.</p></td></tr>
<tr><td style="padding:26px 28px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#e6f6fd;border-radius:14px;"><tr>
<td width="76" style="padding:14px;"><img src="https://cdn.shopify.com/s/files/1/0773/4293/3324/files/micro-mike-mail.png?v=1794481289" width="56" alt="Micro Mike" style="display:block;border:0;"></td>
<td style="padding:14px 16px 14px 0;font-size:15px;line-height:1.5;color:#0b1f33;"><b>Vragen?</b> Antwoord gewoon op deze mail. Vermeld je referentie <b>{{order_code}}</b>, dan helpen we je meteen verder.</td></tr></table></td></tr>
<tr><td style="padding:18px 28px 24px;background:#0b1f33;color:#c9d5e0;font-size:12px;line-height:1.6;" align="center">Microforce BV · Brusselsesteenweg 441, 9050 Gentbrugge<br>
<a href="https://microforce.be/pages/algemene-voorwaarden" style="color:#ffffff;">Algemene voorwaarden</a> · <a href="https://microforce.be/pages/privacybeleid" style="color:#ffffff;">Privacybeleid</a> · <a href="https://microforce.be/pages/buyback" style="color:#ffffff;">Toestel verkopen</a></td></tr>
</table></td></tr></table></body></html>') on conflict (key, language) do update set subject = excluded.subject, body_html = excluded.body_html;
insert into public.buyback_email_templates (key, language, subject, body_html) values ('check_failed_ownership_dropoff', 'fr', 'Nous ne pouvons pas racheter votre {{model}} – {{order_code}}', '<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#eef3f7;font-family:Arial,Helvetica,sans-serif;color:#0b1f33;">
<div style="display:none;max-height:0;overflow:hidden;">Sans preuve de propriété, nous ne pouvons pas racheter votre appareil.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef3f7;"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:100%;background:#ffffff;border-radius:16px;overflow:hidden;">
<tr><td style="padding:24px 28px 18px;border-bottom:4px solid #1fade4;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td><img src="{{logo_url}}" width="170" alt="Microforce" style="display:block;border:0;"></td>
<td align="right" style="font-size:13px;color:#4a5b6b;">Référence<br><b style="font-size:16px;color:#0b1f33;">{{order_code}}</b></td></tr></table></td></tr>
<tr><td style="padding:22px 28px 0;"><h1 style="margin:0 0 10px;font-size:24px;line-height:1.25;color:#0b1f33;">Nous ne pouvons pas racheter votre {{model}}</h1><p style="margin:0;font-size:16px;line-height:1.6;color:#4a5b6b;">Vous n’avez pas pu fournir de preuve de propriété pour votre {{model}}. Sans cette preuve, nous ne pouvons pas racheter l’appareil. Votre demande est donc clôturée et aucun paiement ne sera effectué.</p></td></tr>
<tr><td style="padding:20px 28px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f7fa;border-radius:14px;"><tr><td style="padding:16px 18px;font-size:15px;line-height:1.6;color:#0b1f33;"><b>Récupérer votre appareil</b><br>Vous pouvez récupérer votre appareil dans le magasin où vous l’avez déposé. Indiquez-y votre référence {{order_code}}.</td></tr></table></td></tr>
<tr><td style="padding:12px 28px 0;">{{shop_card}}</td></tr>
<tr><td style="padding:20px 28px 0;"><p style="margin:0;font-size:15px;line-height:1.6;color:#4a5b6b;">Vous retrouvez finalement une facture d’achat ou une attestation de votre opérateur ? Répondez simplement à cet e-mail et nous l’examinerons à nouveau.</p></td></tr>
<tr><td style="padding:26px 28px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#e6f6fd;border-radius:14px;"><tr>
<td width="76" style="padding:14px;"><img src="https://cdn.shopify.com/s/files/1/0773/4293/3324/files/micro-mike-mail.png?v=1794481289" width="56" alt="Micro Mike" style="display:block;border:0;"></td>
<td style="padding:14px 16px 14px 0;font-size:15px;line-height:1.5;color:#0b1f33;"><b>Des questions ?</b> Répondez simplement à cet e-mail. Indiquez votre référence <b>{{order_code}}</b> et nous vous aiderons tout de suite.</td></tr></table></td></tr>
<tr><td style="padding:18px 28px 24px;background:#0b1f33;color:#c9d5e0;font-size:12px;line-height:1.6;" align="center">Microforce BV · Brusselsesteenweg 441, 9050 Gentbrugge<br>
<a href="https://microforce.be/fr/pages/algemene-voorwaarden" style="color:#ffffff;">Conditions générales</a> · <a href="https://microforce.be/fr/pages/privacybeleid" style="color:#ffffff;">Politique de confidentialité</a> · <a href="https://microforce.be/fr/pages/buyback" style="color:#ffffff;">Vendre un appareil</a></td></tr>
</table></td></tr></table></body></html>') on conflict (key, language) do update set subject = excluded.subject, body_html = excluded.body_html;
insert into public.buyback_email_templates (key, language, subject, body_html) values ('check_failed_ownership_ship', 'fr', 'Nous ne pouvons pas racheter votre {{model}} – {{order_code}}', '<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#eef3f7;font-family:Arial,Helvetica,sans-serif;color:#0b1f33;">
<div style="display:none;max-height:0;overflow:hidden;">Sans preuve de propriété, nous ne pouvons pas racheter votre appareil.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef3f7;"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:100%;background:#ffffff;border-radius:16px;overflow:hidden;">
<tr><td style="padding:24px 28px 18px;border-bottom:4px solid #1fade4;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td><img src="{{logo_url}}" width="170" alt="Microforce" style="display:block;border:0;"></td>
<td align="right" style="font-size:13px;color:#4a5b6b;">Référence<br><b style="font-size:16px;color:#0b1f33;">{{order_code}}</b></td></tr></table></td></tr>
<tr><td style="padding:22px 28px 0;"><h1 style="margin:0 0 10px;font-size:24px;line-height:1.25;color:#0b1f33;">Nous ne pouvons pas racheter votre {{model}}</h1><p style="margin:0;font-size:16px;line-height:1.6;color:#4a5b6b;">Vous n’avez pas pu fournir de preuve de propriété pour votre {{model}}. Sans cette preuve, nous ne pouvons pas racheter l’appareil. Votre demande est donc clôturée et aucun paiement ne sera effectué.</p></td></tr>
<tr><td style="padding:20px 28px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f7fa;border-radius:14px;"><tr><td style="padding:16px 18px;font-size:15px;line-height:1.6;color:#0b1f33;"><b>Nous vous renvoyons votre appareil</b><br>Nous renvoyons votre appareil à l’adresse indiquée lors de votre demande. Nous vous préviendrons dès que le colis sera parti.</td></tr></table></td></tr>
<tr><td style="padding:20px 28px 0;"><p style="margin:0;font-size:15px;line-height:1.6;color:#4a5b6b;">Vous retrouvez finalement une facture d’achat ou une attestation de votre opérateur ? Répondez simplement à cet e-mail et nous l’examinerons à nouveau.</p></td></tr>
<tr><td style="padding:26px 28px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#e6f6fd;border-radius:14px;"><tr>
<td width="76" style="padding:14px;"><img src="https://cdn.shopify.com/s/files/1/0773/4293/3324/files/micro-mike-mail.png?v=1794481289" width="56" alt="Micro Mike" style="display:block;border:0;"></td>
<td style="padding:14px 16px 14px 0;font-size:15px;line-height:1.5;color:#0b1f33;"><b>Des questions ?</b> Répondez simplement à cet e-mail. Indiquez votre référence <b>{{order_code}}</b> et nous vous aiderons tout de suite.</td></tr></table></td></tr>
<tr><td style="padding:18px 28px 24px;background:#0b1f33;color:#c9d5e0;font-size:12px;line-height:1.6;" align="center">Microforce BV · Brusselsesteenweg 441, 9050 Gentbrugge<br>
<a href="https://microforce.be/fr/pages/algemene-voorwaarden" style="color:#ffffff;">Conditions générales</a> · <a href="https://microforce.be/fr/pages/privacybeleid" style="color:#ffffff;">Politique de confidentialité</a> · <a href="https://microforce.be/fr/pages/buyback" style="color:#ffffff;">Vendre un appareil</a></td></tr>
</table></td></tr></table></body></html>') on conflict (key, language) do update set subject = excluded.subject, body_html = excluded.body_html;
insert into public.buyback_email_templates (key, language, subject, body_html) values ('check_failed_ownership_dropoff', 'en', 'We cannot buy your {{model}} – {{order_code}}', '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#eef3f7;font-family:Arial,Helvetica,sans-serif;color:#0b1f33;">
<div style="display:none;max-height:0;overflow:hidden;">Without proof of ownership we cannot buy your device.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef3f7;"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:100%;background:#ffffff;border-radius:16px;overflow:hidden;">
<tr><td style="padding:24px 28px 18px;border-bottom:4px solid #1fade4;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td><img src="{{logo_url}}" width="170" alt="Microforce" style="display:block;border:0;"></td>
<td align="right" style="font-size:13px;color:#4a5b6b;">Reference<br><b style="font-size:16px;color:#0b1f33;">{{order_code}}</b></td></tr></table></td></tr>
<tr><td style="padding:22px 28px 0;"><h1 style="margin:0 0 10px;font-size:24px;line-height:1.25;color:#0b1f33;">We cannot buy your {{model}}</h1><p style="margin:0;font-size:16px;line-height:1.6;color:#4a5b6b;">You were unable to provide proof of ownership for your {{model}}. Without that proof we cannot buy the device. Your request has therefore been closed and no payment will be made.</p></td></tr>
<tr><td style="padding:20px 28px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f7fa;border-radius:14px;"><tr><td style="padding:16px 18px;font-size:15px;line-height:1.6;color:#0b1f33;"><b>Collecting your device</b><br>You can collect your device at the store where you dropped it off. Mention your reference {{order_code}} there.</td></tr></table></td></tr>
<tr><td style="padding:12px 28px 0;">{{shop_card}}</td></tr>
<tr><td style="padding:20px 28px 0;"><p style="margin:0;font-size:15px;line-height:1.6;color:#4a5b6b;">Have you found a purchase invoice or a statement from your provider after all? Just reply to this email and we will look at it again.</p></td></tr>
<tr><td style="padding:26px 28px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#e6f6fd;border-radius:14px;"><tr>
<td width="76" style="padding:14px;"><img src="https://cdn.shopify.com/s/files/1/0773/4293/3324/files/micro-mike-mail.png?v=1794481289" width="56" alt="Micro Mike" style="display:block;border:0;"></td>
<td style="padding:14px 16px 14px 0;font-size:15px;line-height:1.5;color:#0b1f33;"><b>Questions?</b> Just reply to this email. Mention your reference <b>{{order_code}}</b> and we will help you right away.</td></tr></table></td></tr>
<tr><td style="padding:18px 28px 24px;background:#0b1f33;color:#c9d5e0;font-size:12px;line-height:1.6;" align="center">Microforce BV · Brusselsesteenweg 441, 9050 Gentbrugge<br>
<a href="https://microforce.be/en/pages/algemene-voorwaarden" style="color:#ffffff;">Terms and conditions</a> · <a href="https://microforce.be/en/pages/privacybeleid" style="color:#ffffff;">Privacy policy</a> · <a href="https://microforce.be/en/pages/buyback" style="color:#ffffff;">Sell a device</a></td></tr>
</table></td></tr></table></body></html>') on conflict (key, language) do update set subject = excluded.subject, body_html = excluded.body_html;
insert into public.buyback_email_templates (key, language, subject, body_html) values ('check_failed_ownership_ship', 'en', 'We cannot buy your {{model}} – {{order_code}}', '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#eef3f7;font-family:Arial,Helvetica,sans-serif;color:#0b1f33;">
<div style="display:none;max-height:0;overflow:hidden;">Without proof of ownership we cannot buy your device.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef3f7;"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:100%;background:#ffffff;border-radius:16px;overflow:hidden;">
<tr><td style="padding:24px 28px 18px;border-bottom:4px solid #1fade4;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td><img src="{{logo_url}}" width="170" alt="Microforce" style="display:block;border:0;"></td>
<td align="right" style="font-size:13px;color:#4a5b6b;">Reference<br><b style="font-size:16px;color:#0b1f33;">{{order_code}}</b></td></tr></table></td></tr>
<tr><td style="padding:22px 28px 0;"><h1 style="margin:0 0 10px;font-size:24px;line-height:1.25;color:#0b1f33;">We cannot buy your {{model}}</h1><p style="margin:0;font-size:16px;line-height:1.6;color:#4a5b6b;">You were unable to provide proof of ownership for your {{model}}. Without that proof we cannot buy the device. Your request has therefore been closed and no payment will be made.</p></td></tr>
<tr><td style="padding:20px 28px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f7fa;border-radius:14px;"><tr><td style="padding:16px 18px;font-size:15px;line-height:1.6;color:#0b1f33;"><b>We are sending your device back</b><br>We will send your device back to the address you gave in your request. We will let you know when the parcel is on its way.</td></tr></table></td></tr>
<tr><td style="padding:20px 28px 0;"><p style="margin:0;font-size:15px;line-height:1.6;color:#4a5b6b;">Have you found a purchase invoice or a statement from your provider after all? Just reply to this email and we will look at it again.</p></td></tr>
<tr><td style="padding:26px 28px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#e6f6fd;border-radius:14px;"><tr>
<td width="76" style="padding:14px;"><img src="https://cdn.shopify.com/s/files/1/0773/4293/3324/files/micro-mike-mail.png?v=1794481289" width="56" alt="Micro Mike" style="display:block;border:0;"></td>
<td style="padding:14px 16px 14px 0;font-size:15px;line-height:1.5;color:#0b1f33;"><b>Questions?</b> Just reply to this email. Mention your reference <b>{{order_code}}</b> and we will help you right away.</td></tr></table></td></tr>
<tr><td style="padding:18px 28px 24px;background:#0b1f33;color:#c9d5e0;font-size:12px;line-height:1.6;" align="center">Microforce BV · Brusselsesteenweg 441, 9050 Gentbrugge<br>
<a href="https://microforce.be/en/pages/algemene-voorwaarden" style="color:#ffffff;">Terms and conditions</a> · <a href="https://microforce.be/en/pages/privacybeleid" style="color:#ffffff;">Privacy policy</a> · <a href="https://microforce.be/en/pages/buyback" style="color:#ffffff;">Sell a device</a></td></tr>
</table></td></tr></table></body></html>') on conflict (key, language) do update set subject = excluded.subject, body_html = excluded.body_html;

-- Statusovergangen in de databasetrigger (enforce_buyback_status_transition) aanvullen.
do $do$
declare d text;
begin
  d := pg_get_functiondef('public.enforce_buyback_status_transition'::regproc);
  if position('check_failed_ownership' in d) > 0 then return; end if;
  -- nieuwe status in de toegestane set
  d := regexp_replace(d, '''check_failed_grading'',(\s+)''done''', '''check_failed_grading'',\1''check_failed_ownership'',\1''done''');
  -- overgangen (Olivier 10/12): afkeuren zonder bewijs van eigendom als het toestel binnen is en een gevraagd bewijs niet goedgekeurd is
  d := regexp_replace(d, '(\s+)IF NOT ok THEN', $r$
  IF new_status = 'check_failed_ownership' THEN
    IF old_status NOT IN ('received_store','shipment_received','check_passed','check_failed_technical','check_failed_grading') THEN
      RAISE EXCEPTION 'Overgang van % naar % is niet toegestaan', old_status, new_status;
    END IF;
    IF NEW.proof_status IS NULL OR NEW.proof_status = 'approved' THEN
      RAISE EXCEPTION 'Afgekeurd, geen bewijs van eigendom kan alleen als er een bewijs gevraagd is dat niet goedgekeurd is';
    END IF;
    ok := true;
  END IF;
  IF old_status = 'check_failed_ownership' THEN
    IF new_status = 'check_passed' THEN
      IF NOT (has_sku AND has_imei) THEN
        RAISE EXCEPTION 'SKU + IMEI/SN vereist voor Afgekeurd, geen bewijs van eigendom -> Goedgekeurd';
      END IF;
      ok := true;
    ELSIF new_status = 'cancelled' THEN
      ok := true;
    END IF;
  END IF;
\1IF NOT ok THEN$r$);
  if position('check_failed_ownership'',' in d) = 0 or position('IF new_status = ''check_failed_ownership'' THEN' in d) = 0 then
    raise exception 'Aanpassing triggerfunctie mislukt';
  end if;
  execute d;
end
$do$;
