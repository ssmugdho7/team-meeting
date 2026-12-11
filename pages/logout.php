<?php
declare(strict_types=1);

// POST /logout (CSRF checked by the router).
logout_user();
flash('You have been signed out.', 'success');
redirect('/');
