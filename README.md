# issue-mirror-sync

GitHub Action. Copie vers un tracker privé une issue publique **approuvée par le propriétaire** (label `ready-for-dev` posé par un utilisateur humain égal au propriétaire du repo).

- Copie le titre et le corps, nettoyés (commentaires HTML, Unicode invisible, HTML, images, longueur plafonnée), cités dans un bloc « contenu non fiable ». Les commentaires ne sont jamais copiés.
- Gel : une modification du titre ou du corps après approbation n'est pas propagée ; le miroir reçoit le label `source-changed` et une notification Telegram part. Pour valider le nouveau texte, retirer puis reposer le label.
- Fermeture et réouverture de l'issue publique suivies par le miroir.
- Mode simulation par défaut (`DRY_RUN` différent de `false`) : aucune écriture dans le tracker, seulement des notifications `[SIMULATION]`.
- Jamais d'interpolation du contenu de l'issue dans une commande : il est lu depuis le fichier d'événement.

Tests : `node --test test/`.
