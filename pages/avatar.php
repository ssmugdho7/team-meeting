<?php
declare(strict_types=1);

// GET /avatar/{id} — public profile photo from storage/avatars (avatar lib loaded by app/bootstrap.php).
avatar_serve((int)($params['id'] ?? 0));
