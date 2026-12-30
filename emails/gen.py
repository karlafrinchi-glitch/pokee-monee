"""Génère les e-mails Cozee & Monee (grille + newsletters du dimanche)."""
import html, hashlib, json, pathlib

OUT = pathlib.Path('/home/claude/repo-pm/emails')
F_SERIF = "'Cormorant Garamond', Georgia, 'Times New Roman', serif"
F_SANS = "Nunito, Arial, Helvetica, sans-serif"


def p(t, size=16, color='#1C1714', mb=16, align='left'):
    return f'<p data-role="body-text" style="margin:0 0 {mb}px 0;font-size:{size}px;line-height:1.8;color:{color};text-align:{align};">{t}</p>'


def h1(t):
    return f'<h1 data-role="headline" style="margin:0 0 16px 0;font-family:{F_SERIF};font-size:32px;line-height:1.2;font-weight:bold;color:#1C1714;text-align:center;">{t}</h1>'


def h2(t):
    return f'<h2 data-role="headline" style="margin:0 0 12px 0;font-family:{F_SERIF};font-size:24px;line-height:1.25;color:#1C1714;">{t}</h2>'


def kicker(t):
    return f'<p data-role="body-text" style="margin:0 0 6px 0;font-size:12px;line-height:1.6;color:#8A5A14;font-weight:bold;letter-spacing:1px;text-transform:uppercase;">{t}</p>'


def section(inner, bg='#FFFFFF'):
    return f'<tr><td style="padding:28px 40px 28px 40px;background-color:{bg};">{inner}</td></tr>'


def cta(label, url):
    return (f'<table role="presentation" cellspacing="0" cellpadding="0" border="0" align="center" style="margin:20px auto 4px;"><tr>'
            f'<td data-role="cta-primary" align="center" style="background-color:#8A5A14;border-radius:999px;padding:14px 28px;">'
            f'<a href="{url}" target="_blank" style="display:block;font-family:{F_SANS};font-size:16px;font-weight:bold;color:#FFFFFF;text-decoration:none;">{label}</a></td></tr></table>')


def menu_rows(rows):
    out = '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">'
    for day, dish, price in rows:
        out += (f'<tr><td style="padding:9px 0;border-bottom:1px solid #EADDC6;font-size:13px;font-weight:bold;color:#8A5A14;width:90px;vertical-align:top;">{day}</td>'
                f'<td style="padding:9px 8px;border-bottom:1px solid #EADDC6;font-size:15px;line-height:1.5;color:#1C1714;">{dish}</td>'
                f'<td style="padding:9px 0;border-bottom:1px solid #EADDC6;font-size:14px;font-weight:bold;color:#1C1714;text-align:right;white-space:nowrap;vertical-align:top;">{price}</td></tr>')
    return out + '</table>'


def page(title, preview, body_rows, image='duo.jpg', alt='Cozee le hérisson et Monee l’écureuil'):
    return f'''<!DOCTYPE html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>{html.escape(title)}</title>
<style>body{{margin:0;padding:0;-webkit-text-size-adjust:100%}}table{{border-collapse:collapse}}img{{border:0;display:block}}</style></head>
<body style="margin:0;padding:0;background-color:#FAF3E4;font-family:{F_SANS};">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td align="center" style="padding:0px 10px 0px 10px;background-color:#FAF3E4;">
<table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;width:100%;background-color:#FFFFFF;">
<tr><td align="center" style="padding:28px 40px 8px 40px;background-color:#FFFFFF;"><p data-role="body-text" style="margin:0;font-family:{F_SERIF};font-size:26px;font-weight:bold;color:#1C1714;letter-spacing:0.5px;">Cozee <span style="color:#D9A441;">&amp;</span> Monee</p></td></tr>
<tr><td data-role="hero-image" style="padding:0px;"><img src="https://cozeemonee.com/email/{image}" width="600" alt="{alt}" style="display:block;width:100%;max-width:100%;height:auto;"></td></tr>
{''.join(body_rows)}
<tr><td align="center" style="padding:32px 40px 32px 40px;background-color:#F4F1EC;">
<p data-role="address" style="margin:0 0 8px 0;font-size:12px;line-height:1.7;color:#6B5E52;">Cozee &amp; Monee · Miramas, France</p>
<p data-role="unsubscribe" style="margin:0 0 8px 0;font-size:12px;line-height:1.7;color:#6B5E52;">Tu reçois cet email suite à ton inscription sur cozeemonee.com. <a href="{{{{ unsubscribe }}}}" style="text-decoration:none;"><span style="color:#6B5E52;text-decoration:underline;">Se désinscrire</span></a></p>
<p data-role="copyright" style="margin:0;font-size:12px;line-height:1.7;color:#6B5E52;">© 2027 Cozee &amp; Monee</p>
</td></tr></table></td></tr></table></body></html>'''


def sign(t='À dimanche prochain, et bonnes courses.'):
    return p(f'{t}<br><span style="font-family:{F_SERIF};font-size:20px;font-style:italic;color:#8A5A14;">Cozee &amp; Monee</span>', mb=0)


APP = 'https://app.cozeemonee.com/'
EMAILS = {}

# ---------- Bienvenue « grille » ----------
EMAILS['grille'] = dict(
    name='Bienvenue grille des cases', subject='Ta grille des cases : le mode d’emploi',
    preview='Comment l’utiliser au magasin, et la version qui se remplit toute seule.',
    html=page('Ta grille des cases : le mode d’emploi', '', [
        section(h1('Ta grille est prête') + p('Merci d’avoir téléchargé ta grille Cozee &amp; Monee. Voici comment t’en servir dès tes prochaines courses.')),
        section(kicker('Le mode d’emploi') + h2('Trois gestes au magasin') +
                p('<b>1. Une case = 1 €.</b> Ton budget de la semaine, c’est ton nombre de cases.', mb=10) +
                p('<b>2. Arrondis à l’euro du dessus.</b> Un paquet à 2,30 € ? Tu coches 3 cases. Tu gardes ainsi une petite marge sans y penser.', mb=10) +
                p('<b>3. Plus de cases, on repose.</b> Chaque ligne pleine, c’est 10 € dépensés. Tu vois en un coup d’œil ce qu’il te reste.', mb=0), bg='#F6EBD3'),
        section(kicker('Pour aller plus loin') +
                p('Glisse ta grille dans ton sac avec un crayon, et refais-en une chaque semaine sur <a href="https://cozeemonee.com/cases" style="color:#8A5A14;font-weight:bold;">cozeemonee.com/cases</a>, à ton nouveau budget.', mb=10) +
                p('En rentrant, note combien de cases il te reste : c’est ce que tu as économisé. Partage ta grille avec <b>#SousLesCases</b>, on adore les voir.', mb=0)),
        section(h2('La version sans crayon') + p('Dans l’appli Cozee &amp; Monee, les cases se cochent toutes seules à chaque article, l’appli retient tes prix d’une semaine à l’autre et prépare ta liste à partir de tes menus.', mb=0) + cta('Essayer l’appli gratuitement', APP)),
        section(sign('Bonnes courses, et à très vite.')),
    ], image='bingo.jpg', alt='Aperçu d’une feuille à imprimer Cozee & Monee'))

# ---------- Newsletters du dimanche ----------
NL = [
    dict(n=1, name='Newsletter 01 · Janvier sans se ruiner', subject='Janvier sans se ruiner : 5 dîners pour 40 €',
         preview='Le menu de la semaine, la liste qui va avec, et un défi pour bien démarrer l’année.',
         title='Janvier sans se ruiner', intro='Après les fêtes, le compte en banque a souvent besoin de souffler. Cette semaine, on te propose cinq dîners simples et chauds, pour 4 personnes, autour de 40 € en tout.',
         menu=[('Lundi', 'Soupe poireaux et pommes de terre, tartines au fromage', '≈ 6 €'), ('Mardi', 'Hachis parmentier maison, salade verte', '≈ 11 €'), ('Mercredi', 'Omelette aux pommes de terre et oignons', '≈ 5 €'), ('Jeudi', 'Dahl de lentilles corail au lait de coco, riz', '≈ 6 €'), ('Vendredi', 'Pâtes au thon, tomate et olives', '≈ 7 €')],
         total='≈ 35 à 40 € pour 4 personnes', tip_t='Fais le tour des placards avant de partir', tip='Riz, pâtes, conserves, épices : note ce que tu as déjà, et raye-le de ta liste. C’est souvent 5 à 10 € de moins sur le ticket.',
         season='Le poireau', season_t='Il est de saison, pas cher et se garde une semaine au frais. En soupe, en fondue avec une crème, ou en gratin avec un reste de jambon.',
         defi='Fixe ton budget de la semaine en cases, et essaie de finir dessous. Tu y arrives ? Partage ta grille avec #SousLesCases.'),
    dict(n=2, name='Newsletter 02 · Soupes de saison', subject='Soupes de saison : 5 repas, une seule liste',
         preview='Des légumes d’hiver, une grande casserole, et des soirées sans prise de tête.',
         title='Soupes de saison', intro='En janvier, les légumes de saison sont les moins chers du rayon. Cette semaine, on mise sur les soupes : une seule liste de courses, des restes qui se congèlent, et des dîners prêts en 30 minutes.',
         menu=[('Lundi', 'Velouté de carottes au cumin, pain grillé', '≈ 4 €'), ('Mardi', 'Minestrone aux haricots blancs et petites pâtes', '≈ 6 €'), ('Mercredi', 'Soupe à l’oignon gratinée', '≈ 5 €'), ('Jeudi', 'Velouté de chou-fleur, œufs mollets', '≈ 6 €'), ('Vendredi', 'Soupe de potiron et lentilles, crème fraîche', '≈ 6 €')],
         total='≈ 27 à 32 € pour 4 personnes', tip_t='Cuisine en double, congèle la moitié', tip='Une soupe se congèle très bien jusqu’à trois mois. Une grande marmite le dimanche, c’est deux dîners déjà payés pour les soirs pressés.',
         season='Le chou', season_t='Vert, blanc ou rouge, il coûte peu et nourrit beaucoup. Émincé cru en salade avec une vinaigrette moutarde, ou braisé avec des lardons.',
         defi='Un repas 100 % placard cette semaine : rien acheté exprès, tout ce qu’il faut est déjà chez toi.'),
    dict(n=3, name='Newsletter 03 · Le défi placard', subject='Le défi placard : une semaine en ne rachetant que le frais',
         preview='Ton placard cache plus de repas que tu ne le crois. On les sort cette semaine.',
         title='Le défi placard', intro='Cette semaine, on vide (un peu) les placards. Le principe : tu ne rachètes que le frais (lait, fruits, légumes, œufs), et tu cuisines avec ce que tu as déjà. Voici cinq idées pour t’inspirer.',
         menu=[('Lundi', 'Riz cantonais avec un reste de jambon, petits pois surgelés et œufs', '≈ 3 €'), ('Mardi', 'Gratin de pâtes au fromage, salade', '≈ 3 €'), ('Mercredi', 'Galettes de légumes râpés, sauce yaourt', '≈ 4 €'), ('Jeudi', 'Pois chiches rôtis aux épices, semoule', '≈ 3 €'), ('Vendredi', 'Crêpes salées avec ce qu’il reste au frigo', '≈ 4 €')],
         total='≈ 15 à 20 € de frais pour 4 personnes', tip_t='Note les dates de péremption', tip='En faisant l’inventaire, place devant ce qui périme en premier. C’est l’une des façons les plus simples de moins jeter, et donc de moins racheter.',
         season='La clémentine', season_t='En pleine saison, elle se vend souvent en grand filet. Parfaite au goûter, en salade de fruits, ou pressée avec une orange.',
         defi='Ne racheter que le frais toute la semaine, et compter à la fin combien de cases tu as économisées.'),
    dict(n=4, name='Newsletter 04 · Le bilan de janvier', subject='Ton bilan de janvier : combien de cases économisées ?',
         preview='Cinq minutes pour faire le point, préparer février et fêter les petites victoires.',
         title='Le bilan de janvier', intro='Un mois vient de passer. C’est le bon moment pour faire le point, sans culpabiliser : on regarde ce qui a marché, ce qui a coincé, et on prépare février.',
         menu=[('Lundi', 'Soupe de légumes et croque-monsieur', '≈ 6 €'), ('Mardi', 'Pâtes à la crème de poireaux', '≈ 5 €'), ('Mercredi', 'Œufs cocotte, pommes de terre au four', '≈ 5 €'), ('Jeudi', 'Chili sin carne, riz', '≈ 6 €'), ('Vendredi', 'Crêpes salées puis sucrées, pour la Chandeleur', '≈ 6 €')],
         total='≈ 28 € pour 4 personnes, spécial fin de mois', tip_t='Trois questions pour ton bilan', tip='Où est parti le plus d’argent ? Quelle enveloppe a dépassé ? Qu’est-ce que je garde pour février ? L’onglet Bilan de l’appli y répond pour toi en un coup d’œil.',
         season='L’endive', season_t='Crue en salade avec des noix et une pomme, ou braisée au four avec un peu de fromage. Elle reste très abordable tout l’hiver.',
         defi='Crée l’image de ton mois dans l’appli (Budget, puis Bilan) et partage-la avec #SousLesCases.'),
]

for d in NL:
    rows = [
        section(kicker(f'Le panier de la semaine · n°{d["n"]}') + h1(d['title']) + p(d['intro'])),
        section(kicker('Le menu de la semaine') + h2('5 dîners, une seule liste') + menu_rows(d['menu']) +
                p(f'<b>Total : {d["total"]}</b>, selon ton magasin.', size=14, mb=0, color='#6B5E52') +
                cta('Retrouver les recettes dans l’appli', APP), bg='#F6EBD3'),
        section(kicker('L’astuce') + h2(d['tip_t']) + p(d['tip'], mb=0)),
        section(kicker('De saison') + h2(d['season']) + p(d['season_t'], mb=0), bg='#EEF3E8'),
        section(kicker('Le défi #SousLesCases') + p(d['defi'], mb=0)),
        section(sign()),
    ]
    EMAILS[f'nl{d["n"]:02d}'] = dict(name=d['name'], subject=d['subject'], preview=d['preview'], html=page(d['subject'], d['preview'], rows))

meta = {}
for k, e in EMAILS.items():
    f = OUT / f'{k}.html'
    f.write_text(e['html'], encoding='utf-8')
    h = hashlib.sha256(f.read_bytes()).hexdigest()
    meta[k] = {k2: e[k2] for k2 in ('name', 'subject', 'preview')} | {'file': str(f), 'sha256': h, 'len': len(e['html'])}
json.dump(meta, open(OUT / 'meta.json', 'w'), ensure_ascii=False, indent=1)
for k, v in meta.items():
    print(k, v['len'], v['sha256'], v['subject'])
