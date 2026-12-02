# Stockage des données et limites réelles (iOS)

## Choix retenu
IndexedDB, avec : transactions « tout ou rien », confirmation d'écriture à l'évènement `complete` de la transaction, demande de stockage persistant (`navigator.storage.persist()`), et sauvegardes manuelles JSON. IndexedDB est la solution de stockage structurée la plus fiable disponible pour une PWA ; elle reste néanmoins un stockage **géré par le navigateur**, pas un fichier que tu contrôles.

## Ce que dit la documentation WebKit (Safari / iOS)
- L'app ajoutée à l'écran d'accueil a le même quota d'origine que Safari (environ 60 % du disque depuis iOS 17).
- Le navigateur peut **évincer** (supprimer) les données d'un site, origine par origine, en commençant par les moins récemment utilisés. Une origine en **mode persistant** ou avec une page active en est exclue.
- `persist()` est une demande : WebKit l'accorde selon ses propres critères (notamment si le site est une app de l'écran d'accueil). **Elle n'est pas garantie.**
- Les données sont supprimées par l'utilisateur via Réglages > Safari > Avancé > Données de sites web, ou en supprimant l'app de l'écran d'accueil.

## Ce que je n'ai pas pu confirmer (à tester sur ton iPhone)
- La règle des « 7 jours sans utilisation » pour les apps de l'écran d'accueil : la documentation officielle et des signalements de développeurs se contredisent. Le test réel est la seule réponse fiable.
- Le stockage entre Safari et l'app installée est **séparé** sur iOS (constaté par les développeurs, non garanti par une doc officielle que j'ai pu consulter) : une donnée saisie dans Safari avant l'installation ne se retrouve pas dans l'app. Plan : exporter depuis Safari, restaurer dans l'app.
- Le comportement du partage de fichier (feuille de partage) dans une PWA installée.

## Risques réels de perte de données
| Situation | Données perdues ? |
|---|---|
| Fermeture de l'app, redémarrage de l'iPhone | Non |
| Mise à jour de Nutri-Local | Non |
| Suppression de l'icône de l'écran d'accueil | **Oui** (les données de l'app sont supprimées) |
| « Effacer l'historique et les données de sites » dans Safari | Possible pour Safari ; à tester pour l'app installée |
| Éviction par iOS (stockage saturé, longue inutilisation) | Possible, non garantie contre malgré `persist()` |
| Perte, vol, panne de l'appareil | **Oui**, sauf sauvegarde externe |
| Navigation privée | Données effacées à la fermeture |

**Conséquence : la sauvegarde externe (fichier JSON conservé ailleurs) est la seule vraie protection.** L'enregistrement automatique « local » ne la remplace pas ; l'application les distingue explicitement.

## Quota et taille
Le journal (texte) est très léger : ordre de grandeur quelques centaines de Ko par an. Le référentiel CIQUAL (étape 3) sera plus volumineux ; sa taille et sa stratégie de cache seront documentées à ce moment-là.
