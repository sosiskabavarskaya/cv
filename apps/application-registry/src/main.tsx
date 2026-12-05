import { TooltipProvider } from '@cv/internal-ui'
import { RegistryProvider } from '@effect/atom-react'
import React from 'react'
import ReactDOM from 'react-dom/client'
import { RouterProvider } from 'react-router'
import { HostBootstrap } from './host/bootstrap'
import { HostPreparationWorkflowProvider } from './host/preparation-workflow-provider'
import { UiLocaleProvider } from './locale/ui-locale'
import { router } from './router'
import './styles.css'

const root = document.querySelector('#root')

if (root === null) {
  throw new Error('Application root element was not found.')
}

ReactDOM.createRoot(root).render(
  <React.StrictMode>
    <RegistryProvider>
      <UiLocaleProvider>
        <HostBootstrap>
          <TooltipProvider delay={400}>
            <HostPreparationWorkflowProvider>
              <RouterProvider router={router} />
            </HostPreparationWorkflowProvider>
          </TooltipProvider>
        </HostBootstrap>
      </UiLocaleProvider>
    </RegistryProvider>
  </React.StrictMode>
)
