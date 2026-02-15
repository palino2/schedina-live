# Schedina Live (MVP gratuito)

Web app frontend-only per monitorare una schedina con:
- inserimento manuale partite
- import da QR/barcode (quando il codice contiene dati leggibili)
- aggiornamento live dei risultati
- quota per evento + puntata globale
- calcolo quota totale e vincita potenziale
- persistenza locale finche non cancelli

## Come avviare

Apri `index.html` in un browser moderno (Chrome/Edge/Safari).

Per camera/scansione, se il browser blocca permessi su file locale, avvia un server statico:

```bash
python3 -m http.server 8080
```

poi apri `http://localhost:8080`.

## Formati import supportati

1. JSON singolo:

```json
{"home":"Inter","away":"Milan","pick":"1","league":"Serie A"}
```

2. JSON con array:

```json
{"stake":10,"matches":[{"home":"Inter","away":"Milan","pick":"1","odd":1.85}]}
```

3. URL con query string:

```txt
https://example.com?home=Inter&away=Milan&pick=1&odd=1.85&league=Serie%20A&stake=10
```

4. Formato ticket bookmaker dedicato (chiave/valore):

```txt
BOOKMAKER=SNAI;STAKE=10;SELECTIONS=Inter-Milan|1|1.85|Serie A,Napoli-Juventus|X|3.10|Serie A
```

5. Testo righe (`squadra-squadra|pick|quota`):

```txt
Inter-Milan|1|1.85
Napoli-Juventus|X|3.10
```

## Architettura a costo 0 EUR

- Frontend statico: nessun server obbligatorio
- Storage: `localStorage` del browser
- Dati risultati: TheSportsDB free endpoint (`api key 123`)

## Limiti importanti

- I barcode delle schedine bookmaker spesso contengono codici interni non pubblici: in quel caso la scansione legge il codice ma non puo ricostruire automaticamente tutte le partite senza API ufficiale del bookmaker.
- I dati live da API gratuite possono avere ritardi o copertura incompleta rispetto a servizi premium.
- La vincita mostrata e la vincita potenziale teorica (stake * quota totale), non un cashout reale bookmaker.
