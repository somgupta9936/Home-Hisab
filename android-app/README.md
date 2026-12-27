# Home Hisab Android app

This Android wrapper is intentionally isolated from the website source and production deployment.
It loads the existing Home Hisab HTTPS website and uses the existing Appwrite backend.

- Application ID: com.homehisab.family
- Version: 1.0.0
- Release outputs: signed APK for direct installation and signed AAB for Google Play.
- Release signing is supplied at build time from GitHub Actions repository secrets.
- Website source, PWA files, production Worker, and backend are not modified by this Android project.

Build locally with Android Studio by opening this folder as a project.
