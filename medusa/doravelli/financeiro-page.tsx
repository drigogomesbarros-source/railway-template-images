import { FinanceIcon } from "../../lib/doravelli-brand"
import { defineRouteConfig } from "@medusajs/admin-sdk"
import { Business } from "../../lib/doravelli-business"
export const config=defineRouteConfig({label:"Financeiro",icon:FinanceIcon})
export default function Page(){return <Business mode="finance"/>}
