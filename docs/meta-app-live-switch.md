# Passaggio app Meta "Regia" in Live mode

> Scopo: rendere visibili al pubblico i post che Regìa pubblica su Facebook.
> Finché l'app è in **Sviluppo**, i post li vedono solo gli amministratori
> dell'app Meta — un utente esterno vede un feed senza quel post. È quello
> che è successo il 21/12 e il 22/12 con Lenny.
>
> App Meta: "Regia" · ID `30017691664501019` · stato attuale `Development`.

## Prerequisiti (prima di chiedere il passaggio a Live)

1. **Privacy Policy URL pubblico**
   - Richiesto da Meta per qualunque app Live.
   - Oggi: `https://regia-sigma.vercel.app/privacy` (controllare che risponda).
   - Nel dashboard Meta: `App → Impostazioni di base → URL Privacy Policy`.

2. **URL Termini di servizio** (opzionale ma consigliato)
   - `https://regia-sigma.vercel.app/terms` (se esiste) oppure uno generico.

3. **URL cancellazione dati utente** (obbligatorio se l'app gestisce dati utente di terzi)
   - Endpoint che risponde alla *data deletion callback* di Meta.
   - Oggi Regìa non memorizza utenti FB di terzi (usa solo il tuo Page Access Token),
     quindi vale la "Statement URL" anziché la callback: una pagina `/data-deletion`
     che spiega *come* l'utente può chiedere la cancellazione (email a te).

4. **Icona app 1024×1024 PNG** + screenshots dell'app.
   - `App → Impostazioni di base → Icona app`.

5. **Verifica aziendale** del Business Portfolio che possiede l'app
   - Si fa in Business Suite → Impostazioni → Sicurezza → Verifica aziendale.
   - Richiede documenti (visura camerale, bolletta intestata all'azienda).
   - Tempi: 1–5 giorni lavorativi.

6. **Advanced access** per gli scope sensibili
   - L'app ha già standard access su: `email`, `public_profile`, `pages_show_list`.
   - Serve **Advanced access** (= App Review) per:
     - `pages_manage_posts` → pubblicare post dalla Page
     - `pages_read_engagement` → leggere insights/post (serve per
       "Collegalo manualmente" e per Sponsorizzazioni)
     - `pages_manage_metadata` → nome/foto Pagina (opzionale)
     - `instagram_basic` + `instagram_content_publish` → IG
     - `business_management` → listare Pagine sotto Business Portfolio
     - `ads_management` + `ads_read` + `pages_manage_ads` → Sponsorizzazioni

## Procedura di App Review

Per ciascun scope Advanced access serve:

1. **Testo di uso-caso** (campo testo ~2000 caratteri) che spieghi *perché*
   e *come* Regìa usa lo scope. Esempio per `pages_manage_posts`:

   > Regìa è una piattaforma di marketing operativo che permette al gestore
   > di una Pagina Facebook (ristoratore, gestore ENI San Marino) di
   > approvare bozze editoriali generate dall'AI e pubblicarle sulla propria
   > Pagina. La pubblicazione avviene solo dopo approvazione esplicita
   > dell'Owner tramite il bottone "Pubblica ora" nel dettaglio della bozza,
   > oppure via scheduling programmato all'orario scelto dall'utente. Il
   > Page Access Token è salvato cifrato lato server e non viene mai
   > esposto al client. L'utente può revocare l'autorizzazione in qualsiasi
   > momento da `/impostazioni → Account social → Scollega`.

2. **Screencast 2–5 min** che mostri l'intero flusso:
   - Login a Regìa
   - Collegamento Meta (flusso OAuth)
   - Scelta Pagina dal picker
   - Apertura di una bozza approvata
   - Clic su "Pubblica ora" / vista del post uscito su FB
   - Scollegamento

3. **Account di test con ruolo admin dell'app** per i reviewer Meta.

## Procedura operativa dopo l'approvazione

1. Nel dashboard Meta: `App → App Review → Mostra richieste approvate`.
2. Toggle `App status: Development → Live` (angolo in alto a destra).
3. In Regìa: `/impostazioni/meta-ads → App Meta → "Conferma: app in Live"`.
4. Da quel momento il publisher (bottone + cron) pubblica realmente.

## Rollback

Se qualcosa va storto (es. post inappropriato uscito automatico):

1. Torna in `/impostazioni/meta-ads → App Meta → "Riporta in Sviluppo"`.
   Questo blocca ogni nuova publish Regìa.
2. In alternativa (più violenta) spegni l'interruttore STOP globale + tutti
   gli interruttori per-marchio nella pagina `Pubblicazione automatica`.

## Note

- **Il flag di Regìa è solo una SAFETY NET**: se spuntato come Live ma l'app
  è ancora in Sviluppo nel dashboard Meta, i post usciranno comunque invisibili.
  È responsabilità dell'Owner tenere allineati i due stati. La pagina Impostazioni
  mostra "LIVE/SVILUPPO" ma rispecchia solo il flag in Regìa.
- Una futura implementazione legge lo stato reale via Graph API
  (`GET /{app-id}?fields=migrations` o equivalente) e sincronizza.
