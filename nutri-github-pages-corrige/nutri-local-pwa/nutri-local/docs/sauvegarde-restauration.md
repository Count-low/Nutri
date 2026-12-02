# Sauvegarde et restauration

## Export (Données & sauvegarde > Exporter)
- Fichier `nutri-local-sauvegarde-AAAA-MM-JJ-HHMM.json` : toutes les données **personnelles** (journal, aliments personnels, mesures, objectifs, profil, catégories, identité d'installation).
- Non inclus : le référentiel alimentaire (livré avec l'app), les journaux techniques, les réglages propres à l'appareil (compteur d'ouvertures, date de dernière sauvegarde).
- Le fichier contient la version du format et du schéma, la date, et une **empreinte SHA-256** de son contenu.
- Remise du fichier : feuille de partage du système (iPhone : « Enregistrer dans Fichiers », iCloud Drive, AirDrop, Mail), sinon téléchargement. Pour un téléchargement, l'application **ne peut pas vérifier** que le fichier a bien été enregistré, et le dit.
- Conserve le fichier **hors de l'appareil** (iCloud Drive, ordinateur).
- Le fichier est en clair (non chiffré) : ne le publie jamais, ne le mets jamais dans GitHub.

## Restauration (mode remplacement)
1. Choisir le fichier : il est entièrement **validé** avant toute action (format, version, structure, doublons, nombres, empreinte). Un fichier modifié ou corrompu est refusé.
2. Un récapitulatif s'affiche (date, volumes, période du journal).
3. Case de confirmation obligatoire : les données actuelles seront remplacées.
4. Une **sauvegarde de sécurité** de l'état actuel est créée et confirmée avant tout remplacement (les 3 dernières sont conservées, exportables).
5. Le remplacement se fait dans **une seule transaction** : en cas d'erreur, rien n'est modifié.
6. Les réglages propres à l'appareil sont conservés.

## Compatibilité de versions
- Sauvegarde d'un schéma **plus récent** que l'application : refusée (mettre l'application à jour).
- Sauvegarde d'un schéma **plus ancien** : convertie quand des migrations de sauvegarde existeront (aucune à ce jour : le schéma est en version 1).

## Nouvel appareil
Exporter sur l'ancien, ouvrir Nutri-Local sur le nouveau, restaurer. Il n'y a pas de synchronisation : chaque appareil garde ses propres données.

## Limites actuelles
- Mode remplacement uniquement (pas de fusion).
- Pas de rappel automatique de sauvegarde ; l'écran affiche seulement l'ancienneté de la dernière.
