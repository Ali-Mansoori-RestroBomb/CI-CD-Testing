# RestroBomb – CI/CD Pipeline Documentation

## 1. Overview

We are implementing a production-ready CI/CD pipeline using **GitHub Actions** for the RestroBomb Monorepo.

Since RestroBomb contains multiple projects in a single repository, the pipeline should use **Affected-Project Detection** to ensure that only modified projects and their dependent projects go through linting, testing and building.

**Main Objective:**
- Reduce unnecessary CI execution time.
- Avoid building and testing the entire monorepo for every change.
- Automate code quality checks, testing and builds.
- Maintain consistent build artifacts between CI and CD.
- Enable reliable staging and production deployments.

---

## 2. CI/CD Pipeline Flow

### CI – Continuous Integration (Before Merge)

1. **Code Checkout**
   - Checkout the latest repository code.
   - Fetch the required base branch for change comparison.

2. **Affected Project Detection**
   - Identify modified files using Git diff.
   - Map changed files to their respective projects.
   - Identify dependent projects when shared code or configurations change.
   - Generate outputs to control subsequent jobs.

3. **Lint (Affected Projects)**
   - Run linting only for affected projects.
   - Detect code quality issues.

4. **Tests (Affected Projects)**
   - Execute relevant available unit, integration and other automated tests.
   - Avoid running unrelated test suites.

5. **Build (Affected Projects)**
   - Build only affected projects.
   - Ensure builds complete successfully.

6. **Upload Artifacts**
   - Package build outputs.
   - Upload versioned artifacts associated with the commit SHA.
   - Preserve artifacts for the CD pipeline.

### CD – Continuous Deployment (After Merge to Main)

1. **Download Artifacts**
   - Retrieve successful CI artifacts for the exact commit.
   - Avoid rebuilding the same code.

2. **Staging Deployment**
   - Deploy artifacts to the staging environment.

3. **Smoke Tests (E2E Test)**
   - Verify application health and basic functionality.
   - Ensure deployment is working correctly.

4. **Production Deployment**
   - Deploy the validated artifacts to production.
   - Apply approval requirements where necessary.

---

## 3. Monorepo – Affected Project Detection

### Why Do We Need It?

RestroBomb contains multiple projects inside one repository.

If a developer modifies only the frontend, there is no reason to rebuild and test unrelated projects unless they depend on the changed code.

**Example:**

| Changed Folder / Files | Expected Execution |
|---|---|
| `client/**` | Frontend |
| `server/**` | Backend |
| `customer-pwa/**` | Customer PWA |
| `website/**` | Website |
| Shared packages | Dependent projects |
| Root configuration | Potentially all affected projects |
| Lockfile changes | Projects using affected dependencies |
| `.github/workflows/**` | Relevant workflow validation |

### How Detection Works

1. Developer pushes code or creates a Pull Request.
2. GitHub Actions checks the difference between the base and current commits.
3. Changed files are identified.
4. Files are mapped to their respective projects.
5. Dependency mapping identifies additional affected projects.
6. Detection generates outputs such as:
   - `client=true`
   - `server=false`
   - `customer_pwa=true`
7. Subsequent jobs execute only for projects marked as affected.

**Important:** Shared dependencies, root configurations and lockfile changes must be handled carefully to avoid skipping projects that actually require validation.

---

## 4. Artifact Management

Artifacts connect CI and CD.

### Without Artifacts

CI Build → CD Rebuild → Deployment

This creates unnecessary build time and can introduce differences between the tested and deployed builds.

### With Artifacts

CI Build → Upload Artifact → Download Artifact → Deployment

The same tested build is promoted through staging and production.

### Expected Artifacts (Without Docker)

| Project | Build Output |
|---|---|
| Frontend | Vite `dist/` |
| Backend | Required Node.js application files |
| Other applications | Their respective production build outputs |

Artifacts should be versioned or associated with the exact commit SHA.

---

## 5. Deployment Approach

Our initial deployment approach is **Without Docker**.

| With Docker | Without Docker (Our Initial Approach) |
|---|---|
| Build Docker images | Build application files |
| Push images to registry | Upload ZIP artifacts |
| Pull images on server | Download artifacts |
| Run containers | Use PM2/systemd and Nginx where applicable |
| Container-based deployment | SSH/rsync-based deployment |

Docker can be introduced later if required.

---

## 6. Issues Identified in Previous CI/CD Workflows

| Issue | Explanation |
|---|---|
| Full Monorepo Execution | Every project could run even when only one folder changed. |
| Missing Affected Detection | No reliable project-level change detection. |
| Missing Dependency Mapping | Shared changes could affect other projects without triggering their checks. |
| Missing Scripts | Some projects may not have configured lint/test scripts. |
| Incomplete Build Coverage | Not all maintained projects were covered. |
| Limited Workflow Triggers | Previous workflow triggers were limited to specific branches. |
| Artifact Handling | CI and CD did not have a reliable artifact handoff. |
| Rebuilding in CD | Rebuilding could produce different outputs from the tested CI build. |
| Environment Variables | Incorrect or missing frontend API environment configuration could break builds. |
| Deployment Reliability | Rollback and deployment coordination needed improvement. |
| Artifact Identification | Using `target_commitish` as an artifact workflow run ID was incorrect. CD should locate the successful CI run associated with the exact commit SHA. |

---

## 7. Important CI/CD Functionalities

| Functionality | Purpose |
|---|---|
| Code Checkout | Retrieve repository code. |
| Change Detection | Identify modified projects. |
| Dependency Detection | Identify dependent projects. |
| Conditional Jobs | Skip unaffected projects. |
| Lint | Identify code quality issues. |
| Tests | Validate application functionality. |
| Build | Compile production applications. |
| Artifact Upload | Store successful build outputs. |
| Artifact Download | Transfer CI builds to CD. |
| Staging Deployment | Deploy to the testing environment. |
| Smoke Tests | Verify basic application health. |
| Production Deployment | Release validated builds. |
| Approval Gates | Control production releases. |
| Rollback | Restore the previous stable version. |

---

## 8. Current Scope vs Future Scope

### Current CI Implementation

- [x] Code Checkout
- [x] Affected-Project Detection
- [x] Lint (Affected Projects)
- [x] Tests (Affected Projects)
- [x] Build (Affected Projects)
- [x] Upload Artifacts

### Future CD Implementation

- [ ] Download CI Artifacts
- [ ] Staging Deployment
- [ ] Smoke Tests
- [ ] Production Deployment
- [ ] Approval Gates
- [ ] Monitoring
- [ ] Rollback Mechanism

**Note:** Additional security checks were discussed but intentionally excluded from the current implementation scope.

---

## 9. Final Architecture

```text
GitHub Repository (RestroBomb Monorepo)
                  |
                  v
           Code Checkout
                  |
                  v
       Affected Project Detection
                  |
          Dependency Mapping
                  |
                  v
       +----------+----------+
       |          |          |
       v          v          v
      Lint       Tests      Build
       |          |          |
       +----------+----------+
                  |
                  v
           Upload Artifacts
                  |
                  v
          Successful CI Build
                  |
                  v
          Download Artifacts
                  |
                  v
          Staging Deployment
                  |
                  v
             Smoke Tests
                  |
                  v
         Production Deployment
                  |
                  v
          Monitoring / Rollback
```

---

## 10. Final Objective

Build an efficient, dependency-aware and production-ready CI/CD pipeline for RestroBomb.

The pipeline should:

1. Detect which projects are affected by code changes.
2. Run linting, tests and builds only for affected projects.
3. Handle shared dependencies and root-level configuration changes correctly.
4. Generate and upload reliable build artifacts.
5. Deploy the exact tested artifacts without unnecessary rebuilding.
6. Support reliable staging and production deployments.

**Core Principle:**

> Build and test only what has changed or what is affected by that change, but never skip a project that depends on the modified code.