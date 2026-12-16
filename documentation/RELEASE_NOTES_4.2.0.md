# Orchestrator 4.2.0 — Notes de version

**Version précédente :** 4.0.0 (7 novembre 2026)

La 4.2 intègre un assistant IA dans le graphe (DAG) et l'éditeur de scripts Monaco. Elle apporte aussi l'authentification Kerberos, le TypeScript dans les briques Backend JS, un nouveau stockage des artefacts par contenu et une refonte de l'éditeur de flows. Flux, données (NeDB comme MongoDB), API et configuration `.env` restent compatibles avec la 4.0.

> Rédigée à partir de l'historique git depuis la 4.0.0 et des modifications en cours sur la branche `main`, pas encore commitées au moment de l'écriture. À relire avant publication.

---

## 1. À lire avant la mise à jour

- **Mongoose est remplacé par le driver `mongodb` officiel.** Les bases existantes restent lisibles sans migration, mais la version de Node.js requise est relevée (voir `engines` dans `package.json`).
- **Format `.or` :** un export peut désormais embarquer les fichiers d'artefacts (champ `artifactsEmbedded: true`). Une version 4.0 ignore ces fichiers à l'import : elle n'importe que le flow.
- **Import d'un `.or` avec artefacts embarqués :** il passe par une seule requête JSON, limitée par `JSON_BODY_LIMIT` (100 Mo par défaut). En base64, cela correspond à environ 75 Mo de fichiers.

## 2. Serveur

- **Authentification proxy Kerberos (GSSAPI).** Prise en charge de l'en-tête d'utilisateur distant et du type d'authentification fournis par un reverse proxy Kerberos. La configuration des en-têtes utilise une syntaxe d'expression ; la documentation a été mise à jour.
- **TypeScript dans les briques Backend JS.** Le code d'une brique Backend JS peut être écrit en TypeScript, qui est compilé avant l'exécution.
- **Artefacts stockés par contenu (SHA-256).**
  - Chaque fichier est stocké une seule fois par empreinte, et découpé en blocs s'il est volumineux.
  - Avant l'envoi, le client hache les fichiers et ne transmet que ceux que le serveur n'a pas encore (`/artifacts/missing`, `/artifacts/blobs`, `/artifacts/manifest`).
  - Les fichiers sont déployés dans `ORCHESTRATOR_EXECUTION_DIR` avant chaque exécution. Un fichier inchangé n'est pas recopié.
  - Les archives (.zip, .tar…) des anciens flows sont encore décompressées.
  - Les artefacts « en ligne » (base64) des anciens flows sont convertis automatiquement à l'enregistrement.
- **MongoDB :** passage au driver officiel `mongodb`. L'option `os` est passée explicitement, ce qui corrige les erreurs de handshake dans les binaires empaquetés.
- **Exécutions :** suppression en lot des exécutions filtrées (`deleteExecutions`).

## 3. Interface web — éditeur de flows

### Fiabilité
- **Ouverture d'un sous-flow.** Le bouton de modification d'une brique `flow` ouvre la session liée sans y recopier la brique du parent.
- **Raccourcis clavier.** Seuls Ctrl+Z, Ctrl+Y (ou Ctrl+Shift+Z), Ctrl+C et Ctrl+V restent actifs. Les anciens raccourcis Ctrl+D (effacer le flow), Ctrl+R, Ctrl+N, Ctrl+P et Ctrl+W sont supprimés : ils détruisaient le flow ou détournaient ceux du navigateur. Aucun raccourci ne s'applique pendant la saisie dans un champ.
- **Annulation.**
  - Effacer le flow demande une confirmation et s'annule avec Ctrl+Z.
  - S'annulent aussi : la mise en page automatique, l'ajout, la duplication et la suppression de briques, et la suppression de liens.
- **Mise en page automatique (Prettify) corrigée.** Elle produisait des positions `NaN` qui rendaient le canevas vide de façon permanente.
- **Champs des briques** (nom, valeur de variable, conditions goto, commentaires) : le curseur ne saute plus à la fin pendant la saisie.

### Assistant IA dans le DAG et Monaco
- **Configuration.** Dans **Admin → AI Settings**, un administrateur choisit l'adresse d'une API compatible OpenAI `/v1`, le modèle par défaut pour tous et, si nécessaire, l'authentification Kerberos (Negotiate). Depuis Monaco, chaque utilisateur peut personnaliser ces réglages pour son compte et revenir aux valeurs par défaut.
- **Conversation.** Le panneau de droite se replie, s'agrandit et se redimensionne. Il conserve l'historique dans l'onglet du navigateur et permet de déplier le raisonnement lorsque le modèle le fournit.
- **Dans Monaco**, l'assistant crée ou modifie un script en tenant compte du langage, des variables et des entrées et sorties de la brique. Un comparatif montre les changements avant validation. Pour Backend JS, l'assistant vérifie que le code proposé utilise JavaScript ESM ou du TypeScript à types effaçables, sans `require()` ni `enum`.
- **Dans le DAG**, l'assistant peut créer, renommer, relier et réorganiser les briques. Il peut aussi parcourir les sous-flows imbriqués et modifier leurs briques depuis le graphe parent. Chaque proposition cible un seul flow. L'aperçu indique son chemin complet et signale les références partagées avant validation.
- **Validation.** Si le modèle répète le type actuel d'une brique ou un lien existant, l'éditeur accepte les autres modifications valides sans dupliquer le lien. Il refuse les changements de type et les cibles ambiguës. Pour un flow de bibliothèque, l'enregistrement est bloqué si la version ou la branche a changé depuis l'aperçu.
- **Données envoyées au modèle.** Depuis le DAG, les scripts et les définitions des sous-flows sont inclus par défaut. Vous pouvez les exclure ou choisir d'ajouter les valeurs des variables. Pour les artefacts, seule l'arborescence est transmise. Vérifiez que les scripts et les messages ne contiennent aucun secret avant l'envoi.

### Lisibilité de l'exécution
- **Brique en échec :** bordure rouge, légende `// failed` et message d'erreur dans la brique. Le détail se déplie. Avant, on voyait un `null` vert.
- Le lien qui sort d'une brique en échec passe en rouge. Les liens ne sont plus animés en permanence : seulement pendant l'exécution de la brique source.
- **Mini-carte et contrôles de zoom** (zoom, ajuster à la vue) sur le canevas.

### Ergonomie
- **Barre d'outils compacte** aux couleurs du thème : boutons groupés, infobulles avec raccourci, vrais états désactivés, bouton « Add node ».
- **Menu d'ajout de brique :**
  - Types groupés en `code`, `control` et `data & notes`.
  - Le menu reste dans la fenêtre et se pilote au clavier.
  - La brique créée apparaît sous le pointeur.
- **Menus contextuels (clic droit) :**
  - Brique : éditer le code, exécuter ou arrêter, renommer, dupliquer, copier, définir comme brique de départ, supprimer.
  - Sélection de plusieurs briques : dupliquer, copier, mise en page automatique, supprimer.
  - Lien : supprimer.
  - Fichiers de l'arbre : ouvrir, exécuter, supprimer.
  - Artefacts : télécharger, ajouter ici, supprimer.
  - Liste des flows : ouvrir, éditer, exécuter, variante, planification, dupliquer, exporter, supprimer.
  - Onglets de session : renommer, session principale, fermer.
- **Éditeur de code (Monaco) :**
  - Thème assorti à l'application, police JetBrains Mono.
  - Échap ferme d'abord l'autocomplétion avant de quitter l'éditeur.
  - Ctrl+S enregistre sans fermer ; « Done » enregistre et revient au graphe.
  - Le bouton « Run node » exécute la brique, avec un panneau de sortie sous l'éditeur.
- **Arbre `// files` :**
  - Lisible en thème clair, avec les icônes colorées par type de brique (code couleur historique conservé).
  - Le fichier ouvert est mis en évidence, un fichier en échec apparaît en rouge.
  - Les artefacts sont dans un dossier `artifacts/` avec glisser-déposer et l'ajout de fichiers ou de dossiers. Ils remplacent le bandeau « Artifacts » de l'en-tête.
- **Écrans étroits :** sous 1100 px, le panneau Versions s'affiche par-dessus le canevas au lieu de le réduire.
- **Export `.or` :** au choix « Flow only » (artefacts en références) ou « With artifacts embedded » (fichier autonome, importable sur n'importe quel serveur). L'import recrée les artefacts embarqués.

### Design system (Terminal Cobalt)
- L'éditeur (briques, barre d'outils, arbre, Monaco) utilise désormais les jetons du design system au lieu des gris Tailwind.
- Nouveau jeton **`--accent-text`** pour le cobalt utilisé en texte ou en icône : #5B9DF0 en sombre, #1667C6 en clair, contraste d'au moins 4,5:1. `--accent` reste réservé aux fonds, bordures et anneaux de focus. Cette règle est ajoutée à `DESIGN.md`.

## 4. Documentation

- Nouveau diagramme BDD des machines de flux et mise à jour des README.
