# Nos vœux, notre famille · 2027

Une application mobile-first de tirage de vœux familiaux. Elle déploie le site statique sur GitHub Pages et délègue la confidentialité et l'intégrité à Supabase/PostgreSQL.

## Ce qui est garanti

- Un dérangement complet est généré dans PostgreSQL au premier tirage : tous les expéditeurs et destinataires sont couverts, sans auto-attribution ni doublon.
- La session est verrouillée avec `FOR UPDATE`; la création de toutes les attributions se fait dans la même transaction.
- Les contraintes SQL `UNIQUE` et `CHECK` protègent les invariants même face à un bug applicatif.
- Une nouvelle tentative ou un rechargement retourne le même destinataire; elle ne régénère jamais le tirage.
- Le résultat individuel exige le code privé du participant. Choisir seulement un prénom ne suffirait pas à préserver le secret sur un site public.
- Les tables ne sont pas lisibles par les visiteurs. Les RPC publiques ne retournent que des données minimales; le tableau global est vide jusqu'à la dernière révélation.

## Architecture

```
React/Vite (GitHub Pages) ── clé publishable ──> Supabase RPC
                                              └─ PostgreSQL + RLS
                                                 claim_draw() [transaction + verrou]
```

`src/` contient l'interface et le client RPC; `supabase/migrations/` est la source de vérité de la sécurité; les workflows ne contiennent aucune clé.

## Démarrage local

Prérequis : Node 22+ et un projet Supabase.

```bash
npm install
Copy-Item .env.example .env.local # PowerShell
npm run dev
```

Renseignez dans `.env.local` l'URL et la clé **publishable/anon** de Supabase. Ces deux valeurs sont prévues pour être publiques. N'ajoutez jamais `service_role` à Vite, GitHub Pages ou GitHub Actions.

## Configurer Supabase

1. Créez un projet Supabase puis, dans SQL Editor, exécutez [`supabase/migrations/20261227000000_family_wishes.sql`](supabase/migrations/20261227000000_family_wishes.sql).
2. Exécutez aussi [`supabase/migrations/20261227000001_shared_secret_admin.sql`](supabase/migrations/20261227000001_shared_secret_admin.sql) puis [`supabase/migrations/20261227000002_edge_admin_gateway.sql`](supabase/migrations/20261227000002_edge_admin_gateway.sql). La dernière migration retire l’ancien accès d’administration direct par RPC et ne laisse les procédures d’administration accessibles qu’au rôle serveur.
3. Créez le mot de passe dans les **Edge Function Secrets** Supabase. Choisissez une valeur aléatoire longue et ne la mettez jamais dans `.env`, une variable `VITE_*`, le dépôt ou GitHub Actions :

   ```powershell
   supabase secrets set ADMIN_PASSWORD='VOTRE_MOT_DE_PASSE_ALEATOIRE_LONG'
   ```

   Facultatif mais conseillé en production, restreignez les origines autorisées :

   ```powershell
   supabase secrets set ADMIN_ALLOWED_ORIGIN='https://votre-compte.github.io'
   ```

4. Déployez vous-même la fonction [`admin-gateway`](supabase/functions/admin-gateway/index.ts) après les migrations :

   ```powershell
   supabase functions deploy admin-gateway
   ```

5. Ouvrez `/admin` en développement (ou `#/admin` sur une instance GitHub Pages), saisissez votre mot de passe, puis ajoutez les prénoms et un code privé distinct par personne. Après validation, le mot de passe est effacé du formulaire; seul un jeton temporaire opaque reste en mémoire de l’onglet.

L’administration ne crée aucun compte et n’utilise pas Supabase Auth. Les tables restent inaccessibles directement par RLS. Chaque action passe par l’Edge Function, qui vérifie un jeton de session temporaire avant d’appeler les procédures SQL réservées au rôle serveur. Dès le lancement, la liste est verrouillée au niveau SQL. La réinitialisation exige la phrase exacte `RÉINITIALISER LE TIRAGE`, supprime les attributions dans une transaction et conserve les participants.

### Contrôles Supabase à vérifier avant production

- Gardez la clé `service_role` hors des clients et des logs. Elle n’est disponible que dans l’environnement sécurisé de l’Edge Function.
- Vérifiez avec la clé publishable qu’un `select * from assignments` est refusé par RLS.
- Vérifiez qu’un appel direct à `edge_admin_*` avec la clé publishable est refusé.
- Vérifiez qu’un appel à `admin-gateway` sans en-tête `x-admin-session` est refusé et qu’un jeton révoqué par déconnexion ne fonctionne plus.

## Tests et contrôles

```bash
npm run build  # vérification TypeScript + production build
npm test       # 2, 3, 5, 10, 50 participants; unicité; idempotence; finalisation
npm run lint
```

Les tests unitaires couvrent l'algorithme et le contrat de réessai/double clic. La migration fournit la couverture d'intégration qui dépend du serveur : `FOR UPDATE` protège deux appels concurrents, `UNIQUE(session_id, sender_id/recipient_id)` interdit les doublons, `CHECK(sender_id <> recipient_id)` interdit l'auto-attribution, et les fonctions vérifient la liste verrouillée et une session complète avant la publication finale. Pour une recette de production, réalisez les contrôles listés ci-dessus sur un projet Supabase de test avant d'utiliser des prénoms réels.

## Déployer sur GitHub Pages

1. Poussez ce dossier sur GitHub, branche `main`.
2. Dans **Settings → Pages**, choisissez **GitHub Actions** comme source.
3. Dans **Settings → Secrets and variables → Actions → Variables**, créez :
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_PUBLISHABLE_KEY`
   - `VITE_BASE_PATH` : `/nom-du-repository/` (ou `/` pour `utilisateur.github.io`).
4. Les workflows ont besoin de ces variables pendant `npm run build`. Mettez-les dans l'environnement du workflow si vous préférez les valeurs injectées explicitement; elles ne sont pas secrètes, mais peuvent aussi être des GitHub Secrets par politique interne.
5. Poussez sur `main`. `ci.yml` valide les PR et `deploy.yml` vérifie build, tests et lint avant de publier l'artefact.

La navigation utilise des hash routes (`#/admin`, `#/choose`) : GitHub Pages n'a donc pas besoin de réécriture de routes.

## Limite importante de sécurité

Un simple sélecteur de prénom sur une URL publique ne peut pas authentifier une personne : quiconque peut sélectionner le prénom d'autrui. C'est pourquoi ce projet ajoute le code individuel minimal après la sélection demandée. Pour une assurance plus forte, remplacez ce code par Supabase Auth avec une invitation par participant et liez chaque `participant_id` à `auth.uid()` dans `claim_draw`.
