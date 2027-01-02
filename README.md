# Rollup — ma ludothèque

Catalogue personnel de jeux de société : enregistrer sa collection, la filtrer
(nombre de joueurs présents, durée, catégorie, complexité, favoris, déjà joué)
et laisser le hasard trancher avec le bouton **« Trouve-moi un jeu »**.

- Interface en HTML, CSS et JavaScript natifs (modules ES), **aucune étape de build**
- Petit serveur Node **sans aucune dépendance** (`node:http` + `node:sqlite`) :
  la bibliothèque est rangée dans une base SQLite sur le NAS, **commune à tous les appareils**
- **Historique des parties** et **classement entre amis** : « On y a joué » en quelques touches
- Accueil en dashboard : le tirage au sort, les dernières parties et le classement
- **Tirage qui favorise les jeux oubliés** (réglable) et **statistiques** sur la fiche de chaque jeu
- **Scan de la boîte par l'IA** (facultatif) : une photo, et la fiche du jeu se remplit
- **Mode sombre** automatique (suit l'appareil), forçable depuis l'en-tête
- Sauvegardes automatiques quotidiennes, import/export JSON (historique compris) et CSV
- Responsive : grille de 3 cartes par ligne sur ordinateur, 2 sur mobile
- Image Docker publiée sur `ghcr.io/jeremyomns/rollup`, installable depuis l'app Docker d'UGOS

## 1. Lancer en local

```bash
# Avec le serveur (comme sur le NAS) — Node 22.13 ou plus récent
cd rollup
npm run dev
# → http://localhost:3000   (données dans le dossier data/ du projet)

# Sans serveur, pour un simple coup d'œil
python3 -m http.server 8080
# → http://localhost:8080   (mode local : données dans le navigateur)

# Avec Docker
docker compose up -d --build
# → http://localhost:8080
```

L'appli détecte seule le serveur : s'il répond, la bibliothèque est partagée ;
sinon elle passe en **mode local** (stockage du navigateur). Les Paramètres indiquent le mode actif.

Au premier lancement, 12 jeux fictifs sont installés pour que l'application ne soit pas vide.
Ils se suppriment en un clic depuis **Paramètres → Tout supprimer** (ils ne reviennent pas ensuite).

## 2. Arborescence

```
rollup/
├── index.html                 Coquille de l'application (en-tête, nav, conteneur)
├── manifest.webmanifest       Installation sur l'écran d'accueil mobile
├── package.json               Version de l'appli et commandes (aucune dépendance pour l'appli ;
│                              puppeteer-core et axe-core pour les seuls tests Chrome)
├── css/
│   └── styles.css             Feuille de style unique (variables de design en haut)
├── assets/
│   └── favicon.svg            Logo
├── js/                        INTERFACE (exécutée dans le navigateur)
│   ├── app.js                 Point d'entrée : données, premier lancement, routeur
│   ├── router.js              Routeur par hash (#/...)
│   ├── model.js               LOGIQUE MÉTIER des jeux : référentiels, validation, filtres, tirage
│   ├── history.js             LOGIQUE MÉTIER des parties : joueurs, classement, « déjà joué »,
│   │                          poids du tirage, statistiques d'un jeu, dates
│   ├── store.js               DONNÉES : adaptateurs NAS (API) et local (LocalStorage)
│   ├── io.js                  Import/export JSON et CSV, redimensionnement des images
│   ├── bgg.js                 Import de la collection BoardGameGeek (export CSV)
│   ├── seed.js                Les 12 jeux de démonstration (marqués « démo »)
│   ├── state.js               État d'interface partagé (filtres, tri, dernier tirage)
│   ├── ui/                    dom.js, filters.js, dice.js, cards.js, theme.js, demo.js, crop-dialog.js,
│   │                          plays.js (listes, classement), play-dialog.js (« On y a joué »)
│   └── pages/                 home.js, library.js, form.js, detail.js, plays.js, settings.js
├── server/                    SERVEUR (exécuté dans le conteneur)
│   ├── index.js               Démarrage, contrôle du dossier de données, sauvegarde quotidienne
│   ├── app.js                 API REST, couvertures et fichiers de l'interface
│   ├── db.js                  Base SQLite, migrations au démarrage, sauvegardes
│   ├── covers.js              Couvertures rangées en fichiers (data/covers)
│   └── scan.js                Scan de la boîte : appel à l'API Claude d'Anthropic (clé sur le NAS)
├── tests/
│   ├── logic.test.mjs         29 tests de la logique des jeux (filtres, tirage, CSV)
│   ├── history.test.mjs       12 tests des parties et du classement
│   ├── server.test.mjs        15 tests du serveur (API, sauvegardes, sécurité des fichiers)
│   ├── collection.test.mjs    19 tests : couvertures, migration 0.3 → 0.4, démo, import BGG
│   ├── jeu.test.mjs           7 tests : « déjà joué », poids du tirage, statistiques d'un jeu
│   ├── scan.test.mjs          9 tests du scan, contre un faux serveur Anthropic
│   ├── cadrage.test.mjs       4 tests du cadre de la photo
│   └── e2e/scenarios.mjs      63 scénarios dans Chrome (plusieurs appareils, accessibilité)
├── .github/workflows/
│   └── image.yml              Teste l'image comme sur le NAS, puis la publie à chaque version
├── Dockerfile
├── docker-compose.yml         Compose qui compile l'image (Mac, Dokploy)
└── docker-compose.nas.yml     Compose à coller dans UGOS (image publiée, rien à compiler)
```

`js/model.js` et `js/history.js` sont partagés par le navigateur **et** le serveur : la forme
d'un jeu ou d'une partie et leurs règles de validation ne sont écrites qu'une fois. Les pages ne parlent qu'au `store`,
qui choisit l'adaptateur (NAS ou local) au démarrage.

## 3. Tests

```bash
npm test                  # logique et serveur, sans rien installer
npm ci && npm run test:e2e   # scénarios dans Chrome (Chrome du système, ou CHROME_PATH)
```

Couvre les bornes des tranches de durée, la combinaison des filtres, la règle
« le tirage ne sort jamais des filtres actifs », les aller-retours CSV / JSON, et côté
serveur : création/modification/suppression, normalisation, remplacement atomique avec
sauvegarde préalable, restauration d'une sauvegarde, refus des requêtes trop lourdes, et
le fait que ni le code du serveur ni la base ne sont jamais servis. Depuis la 0.4.0 :
couvertures rangées en fichiers (et seulement de vraies images), migration d'une base 0.3,
recopie et rangement des couvertures au démarrage, import BoardGameGeek et jeux de démo.

À chaque envoi sur GitHub, le circuit `image.yml` relance ces tests, construit l'image,
la démarre **avec `docker-compose.nas.yml`** (dossier de données appartenant à `1000:10`),
vérifie l'interface et l'API, recrée le conteneur pour s'assurer que les données restent,
et contrôle que le message d'aide s'affiche quand la ligne `user` est fausse. Il lance aussi les
63 scénarios Chrome : deux appareils sur le même serveur, mise à jour depuis une base 0.3,
import BGG, tirage, accessibilité (axe-core, clair et sombre), téléphone. puppeteer-core et
axe-core ne servent qu'à ces tests : ils ne sont jamais copiés dans l'image.

## 4. NAS UGREEN (UGOS Pro), sans terminal

GitHub fabrique l'image Docker et la publie sur `ghcr.io/jeremyomns/rollup`.
Le NAS la télécharge : pas de SSH, pas de code à copier.

### Publier une version

1. Le même numéro doit figurer dans `package.json` (`"version"`) et à la fin de la ligne
   `image:` de [`docker-compose.nas.yml`](docker-compose.nas.yml).
2. Sur GitHub : **Releases** → **Draft a new release** → étiquette `v0.6.2`
   (même numéro, précédé d'un `v`), cible `main` → **Publish release**.
3. Onglet **Actions** : « Tester et publier l'image » passe au vert en quelques minutes.
   La publication est refusée si les numéros ne concordent pas.
4. **La première fois seulement** : profil GitHub → **Packages** → `rollup` →
   **Package settings** → **Change visibility** → **Public**. L'image contient le code de
   l'appli, jamais tes données (elles sont dans le dossier `data` du NAS).

### Première installation

1. **Centre d'applications** → installer **Docker** si ce n'est pas fait.
2. Dans l'app **Fichiers**, dans le dossier partagé `docker`, créer `rollup` puis, dedans, `data`.
   Le créer soi-même : si Docker le crée, il lui donne de mauvais droits.
3. **Docker** → **Projet** → **Créer**. Nom : `rollup`. Chemin de stockage : `docker/rollup`.
4. Coller tout le contenu de [`docker-compose.nas.yml`](docker-compose.nas.yml), puis déployer.
5. Ouvrir le journal du conteneur `rollup` :
   - `Rollup … est prête` : ouvrir `http://IP-DU-NAS:8085`.
   - « Rollup ne peut pas démarrer » : le journal donne une ligne `user: "…"` à recopier
     à la place de celle du projet, puis redéployer. C'est la même valeur que pour Boussole.

Port déjà pris : remplacer `8085:3000` par `8086:3000` (seul le nombre de gauche change).

### Passer de la version 0.1.0 à la 0.2.0

La 0.1.0 gardait la bibliothèque dans chaque navigateur ; à partir de la 0.2.0 elle est sur le NAS.

1. Créer le dossier `docker/rollup/data` dans l'app **Fichiers**.
2. **Docker** → **Projet** → `rollup` → **⋯** → **Paramètres** → **Configuration Compose** :
   remplacer **tout** le contenu par celui de `docker-compose.nas.yml` (il ajoute le dossier
   de données et le port interne change : `8085:3000`). Redéployer.
3. Ouvrir Rollup **à la même adresse qu'avant**, dans le navigateur où la collection a été
   saisie : l'appli propose de **transférer** ses jeux sur le NAS. Accepter.
   Les autres appareils voient ensuite la même bibliothèque.

Si un autre navigateur contient encore des jeux d'avant, **Paramètres → Jeux restés dans ce
navigateur → Ajouter au NAS** les fusionne (un jeu du même nom est mis à jour, pas dupliqué).

### Mettre à jour

1. Publier la nouvelle version (ci-dessus).
2. **Docker** → **Projet** → `rollup` → **⋯** → **Paramètres** → **Configuration Compose** :
   changer le numéro à la fin de la ligne `image:`, puis **redéployer**.
   « Redémarrer » ne suffit pas : il relance l'ancienne image.

Revenir en arrière : remettre l'ancien numéro et redéployer.

Passage de la 0.3 à la 0.4.0 : au premier démarrage, les couvertures importées sortent de la
base pour devenir des fichiers (`data/covers`) et les jeux de démo reçoivent leur marque. Juste
avant, une copie de la base intacte est faite dans `backups/avant-remplacement` (le journal du
conteneur l'indique). Pour revenir à la 0.3.1, remettre `0.3.1` **et** restaurer cette copie
(voir ci-dessous) : la 0.3.1 ne sait pas lire les couvertures rangées en fichiers.

### Sauvegardes et restauration

Tout est dans `docker/rollup/data` :

| Fichier / dossier | Contenu |
|---|---|
| `rollup.db` (+ `-wal`, `-shm`) | la base en service |
| `covers/` | les couvertures importées, une image par fichier (nom = empreinte du contenu) |
| `backups/auto/` | une copie par jour (14 gardées) |
| `backups/avant-remplacement/` | copie faite avant chaque import « remplacer » ou vidage (10 gardées) |
| `backups/manuelle/` | bouton **Paramètres → Sauvegarder** (30 gardées) |
| `backups/covers/` | les couvertures, recopiées à chaque sauvegarde (jamais effacées) |

Le dossier `backups/` se suffit donc à lui-même : c'est lui qu'il faut copier hors du NAS.

Restaurer : arrêter le projet `rollup` (attendre l'arrêt), supprimer `rollup.db`,
`rollup.db-wal` et `rollup.db-shm`, copier la sauvegarde choisie dans `data` en la renommant
`rollup.db`, puis relancer le projet. Au démarrage, les couvertures dont la base a besoin et qui
manqueraient dans `covers/` sont recopiées depuis `backups/covers/`. Une couverture qui ne sert
plus (jeu supprimé, image remplacée) est retirée de `covers/` seulement si sa copie existe dans
`backups/covers/`. Pour une copie hors du NAS, garder aussi un export JSON, qui contient les images.

### Accès hors de chez soi

N'ouvre jamais ce port sur ta box. Passe par Tailscale, comme pour Boussole.

## 5. Autres hébergements

```bash
# Docker seul : la base va dans le volume « rollup-data »
docker build -t rollup .
docker run -d --name rollup --restart unless-stopped -p 8080:3000 -v rollup-data:/data rollup

# Docker Compose (dossier data/ du projet)
docker compose up -d --build
ROLLUP_PORT=9000 docker compose up -d --build   # autre port
```

**Dokploy** : application de type **Compose**, ce dépôt, `docker-compose.yml` ; domaine sur le
service `rollup`, **port 3000**, HTTPS activé.

Le conteneur écoute sur le port **3000**, répond sur **`/healthz`**, tourne avec un système de
fichiers en lecture seule et n'écrit que dans `/data`.

## 6. Données

Un jeu est stocké sous cette forme :

| Champ | Type | Remarque |
|---|---|---|
| `name` | texte | obligatoire |
| `image` | texte | URL `https://…`, ou image importée : envoyée en data URL, rangée par le serveur dans `data/covers` (`covers/<empreinte>.jpg`) ; toujours affichée en entier |
| `minPlayers` / `maxPlayers` | entier | le filtre « joueurs » teste `min ≤ n ≤ max` |
| `duration` | entier | minutes |
| `category` | `strategie`, `cooperation`, `ambiance`, `reflexion`, `familial`, `cartes`, `autres` |
| `complexity` | `facile`, `intermediaire`, `expert` |
| `description` | texte | commentaire personnel |
| `favorite` / `played` | booléen | utilisés par les filtres |
| `year` | entier ou vide | année de sortie (facultatif) |
| `bggId` | texte | numéro de la fiche BoardGameGeek (facultatif ; un lien collé est reconnu) |
| `demo` | booléen | jeu de démonstration, retirable en un clic |

**Parties.** Une partie retient le jeu (et une copie de son nom, pour que l'historique reste
lisible si le jeu est supprimé), la date, les joueurs, et soit le ou les gagnants (plusieurs en
cas d'égalité), soit, pour un coopératif, la victoire ou la défaite collective. Les points sont
facultatifs : sans gagnant choisi, le meilleur score l'emporte.

**Classement.** Il compte les **victoires** en compétition, puis départage au taux de victoire,
puis au nombre de parties. Une partie sans gagnant noté ne fait baisser personne, et les
coopératives comptent dans les parties jouées sans entrer dans les victoires. Périodes : ce
mois, cette année, depuis toujours. Un joueur qui a des parties ne peut pas être supprimé
(seulement renommé, et l'historique suit).

**Couvertures.** Une image importée depuis un appareil est réduite par le navigateur
(1000 px de côté sur le NAS, 600 px en mode local), envoyée au serveur, qui la range en fichier
et ne garde que son chemin. Le fichier est servi sur `/covers/<nom>` avec un cache d'un an :
le nom change si l'image change. Les listes restent légères quel que soit le nombre de jeux.
Seuls les JPEG, PNG, WebP et GIF dont le contenu correspond au format annoncé sont rangés ;
le reste (SVG, URL) est gardé tel quel.

**API** (utilisée par l'interface) : `GET /api/info`, `GET /api/revision` ; pour chaque collection `games`,
`players` et `plays` : `GET /api/<collection>`, `PUT /api/<collection>/:id`,
`DELETE /api/<collection>/:id`, `PUT /api/<collection>` (remplacement complet, précédé d'une
sauvegarde) ; `PUT /api/library` (restauration complète jeux + joueurs + parties) ;
`GET /api/meta`, `PUT /api/meta/:clé`, `POST /api/backups`.

**Entre appareils** : chaque modification est enregistrée immédiatement sur le NAS. Un appareil
resté ouvert vérifie s'il y a du nouveau en revenant sur son onglet, en changeant de page, et
toutes les 30 secondes. Cette vérification ne coûte que quelques octets (`GET /api/revision`,
un compteur qui change à chaque écriture) : la bibliothèque n'est retéléchargée que si elle a
changé, et l'écran n'est redessiné que dans ce cas. L'interface et l'API sont compressées (gzip).

**Mode sombre** : le choix (automatique, clair, sombre) est propre à chaque appareil.

**Écran d'accueil de l'iPhone.** Safari → Partager → *Sur l'écran d'accueil* propose le nom
« Rollup » et l'icône PNG de 180 px (`assets/icon-180.png`, aussi servie à `/apple-touch-icon.png`,
où l'iPhone la cherche d'office). Les titres de page commencent tous par « Rollup ». L'iPhone
garde en mémoire l'icône d'un site : après un changement, supprimer l'icône de l'écran d'accueil,
effacer les données du site dans Réglages › Safari, puis l'ajouter à nouveau.

**« Déjà joué »** se déduit de l'historique : un jeu avec au moins une partie notée est
« déjà joué », et le redevient « jamais joué » si ses parties sont supprimées. La case
*Déjà joué avant Rollup* du formulaire sert aux parties jouées avant l'appli (l'import BGG la
coche si BGG compte des parties). Noter une partie ne coche plus cette case.

**Tirage.** Réglage Paramètres → *Favoriser les jeux pas sortis depuis longtemps*, actif
d'office et commun à tous les appareils (`weightedDraw` dans les métadonnées). Chaque jeu a un
poids : 1 s'il est sorti aujourd'hui, +1 tous les 45 jours, jusqu'à 5 (six mois et plus) ;
5 s'il n'a jamais été joué, 4 s'il n'a été joué qu'avant Rollup. Sa chance est proportionnelle
à son poids : aucun jeu n'est exclu. Désactivé, tous les jeux ont la même chance. Dans les deux
cas, le tirage reste dans les filtres et ne ressort pas deux fois de suite le même jeu. Le
résultat indique « Dernière partie il y a… » quand le jeu a déjà une partie notée.

**Scan de la boîte par l'IA (facultatif).** Dans *Ajouter un jeu*, le bouton *Prendre la photo*
ouvre l'appareil photo du téléphone (un simple champ fichier : ça marche aussi en http ; un viseur
en direct demanderait HTTPS). Un écran *Cadre la boîte* propose ensuite un cadre carré centré, à
ajuster par les coins ou en le glissant (au clavier : flèches pour déplacer, Maj + flèches pour
redimensionner, Entrée pour analyser, Échap pour annuler) ; seule la zone cadrée, réduite à 1000 px,
part au NAS, qui l'envoie à l'API Claude d'Anthropic avec **sa** clé : le
navigateur ne voit jamais la clé. L'IA renvoie le nom, l'année, les joueurs, la durée, la
catégorie, la complexité et une courte description ; la fiche se remplit (champs surlignés tant
qu'ils ne sont pas retouchés), la photo devient la couverture, et rien n'est enregistré avant que
tu valides. Si l'IA hésite, elle propose jusqu'à trois jeux (« C'est lequel ? ») ; si elle n'a pas
lu les chiffres sur la boîte, la fiche le dit. Un jeu déjà dans la bibliothèque est signalé.

Pour l'activer : crée une clé d'API sur platform.claude.com (facturation à l'usage, indépendante
d'un abonnement Claude), puis dans la configuration Compose du NAS, retire le `#` devant
`ANTHROPIC_API_KEY` et colle la clé entre les guillemets ; redéploie. Paramètres → *Scan des
boîtes par l'IA* indique l'état et propose *Vérifier la clé*. Sans clé, le bouton n'apparaît pas.

| Variable | Par défaut | Rôle |
|---|---|---|
| `ANTHROPIC_API_KEY` | (vide) | Clé d'API ; absente, le scan est désactivé |
| `ROLLUP_SCAN_MODEL` | `claude-haiku-5-5` | Modèle utilisé (le plus économique qui lit les images) |
| `ROLLUP_SCAN_PER_HOUR` | `30` | Scans au plus par heure : Rollup n'a pas de mot de passe |

Seules les photos envoyées au scan partent chez Anthropic, rien d'autre de la bibliothèque.
API : `POST /api/scan` `{ image: "data:image/jpeg;base64,…" }` → `{ found, reason, candidates[] }` ;
`POST /api/scan/check` vérifie la clé ; `GET /api/info` indique `scan.enabled`.

**Fiche d'un jeu.** Le bloc *Parties de ce jeu* donne, dès la première partie : nombre de
parties (dont coopératives), dernière partie, joueur le plus titré (plusieurs en cas
d'égalité), score le plus haut, nombre moyen de joueurs, et bilan des parties coopératives.

**Pas de mot de passe** : toute personne sur ton réseau qui connaît l'adresse peut consulter et
modifier la bibliothèque. C'est voulu pour cette version (usage à la maison).

**Export / import.** Paramètres → *Exporter en JSON* (fidèle : images, joueurs et parties) ou
*Exporter en CSV* (lisible dans Excel / Numbers). À l'import, les intitulés de colonnes
français ou anglais sont reconnus (`nom`, `joueurs min`, `durée`, `catégorie`…), le
séparateur `,` `;` ou tabulation est détecté automatiquement, et tu choisis entre
*ajouter* et *remplacer*. Un export JSON complet propose de **tout restaurer** (jeux, joueurs
et historique) ou de n'ajouter que les jeux. L'export JSON réintègre les couvertures rangées
sur le NAS : il se suffit à lui-même. L'export CSV donne pour elles un lien complet vers le NAS,
reconnu si le fichier est réimporté.

**BoardGameGeek.** Paramètres → *Importer ma collection BoardGameGeek*. Sur BGG : ta collection
→ *Download* → *owned* ; BGG envoie le lien du fichier `.csv` dans la messagerie GeekMail.
Sont repris : nom, nombre de joueurs, durée, complexité (poids BGG : moins de 2 = Facile,
moins de 3 = Intermédiaire, au-delà = Expert), année, numéro de fiche, « déjà joué » si BGG
compte des parties, et ton commentaire BGG. Extensions et jeux non possédés (souhaits, anciens
jeux) sont ignorés. Un jeu déjà présent (même numéro BGG ou même nom, sans tenir compte des
majuscules ni des accents) est seulement complété, jamais écrasé ; réimporter le même fichier
ne change rien. L'export de BGG ne contient ni les couvertures ni les catégories : les jeux
arrivent dans « Autres ». Une sauvegarde est faite juste avant l'import.

**Jeux de démo.** Les 12 jeux d'exemple portent la marque `demo` (et une pastille « Démo »).
Tant qu'il y en a, la bibliothèque affiche un bandeau *Retirer les jeux de démo* ; les parties
notées sur ces jeux peuvent partir avec eux (case cochée par défaut). Les jeux de démo installés
avant la 0.4.0 sont reconnus et marqués une fois, au premier démarrage.

## 7. Faire évoluer le projet

- **Nouveau champ** (éditeur, année, note…) : ajouter la valeur par défaut dans
  `emptyGame()` et `normalizeGame()` (`model.js`, partagé avec le serveur), le champ dans
  `pages/form.js`, son affichage dans `pages/detail.js` / `ui/cards.js`, et la colonne dans
  `FIELDS` (`io.js`). Rien à changer côté base : chaque jeu y est rangé tel quel.
- **Statistiques supplémentaires** (jeu préféré d'un joueur, séries de victoires…) : tout part
  de `store.plays()` ; ajouter le calcul dans `js/history.js` (testable sans navigateur), puis
  l'afficher via `js/ui/plays.js`.
- **Nouveau filtre** : ajouter la clé dans `emptyFilters()` et sa règle dans
  `matchesFilters()` (`model.js`), puis un groupe de puces dans `ui/filters.js`.
- **Autre stockage** (Supabase, Airtable…) : écrire un adaptateur avec la même interface que
  ceux de `js/store.js` (`load`, `put`, `remove`, `replaceAll`, `getMeta`, `setMeta`, `info`).
- **Changer la palette** : les variables de couleur sont regroupées en haut de `css/styles.css`.
- **Lancer de dé** : `DICE_SETTINGS` en haut de `js/ui/dice.js` — `duration` (2500 ms, durée
  du jet) et `pause` (260 ms de temps mort avant l'annonce du jeu). La trajectoire, les rebonds
  et le freinage sont dans les images clés `dice-throw` / `dice-spin` de `css/styles.css`.
  Pour revenir à un seul dé, supprimer l'appel `diceSlot('b')` dans `diceMarkup()`.

Licence : usage personnel.
